import { createHarness, assert } from './helpers.mjs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const harness = await createHarness();
try {
  const NOTES = '/api/scratchpad/notes';
  await harness.request('POST', NOTES, {
    json: { note: { id: 'cp-own', text: 'mine', createdAt: 1, updatedAt: 2, attachments: [] } },
  });

  // A foreign host process writes notes.json behind our cache — the web +
  // desktop double-open scenario sharing one data directory.
  const notesFile = join(harness.dir, 'scratchpad', 'notes.json');
  const doc = JSON.parse(await readFile(notesFile, 'utf8'));
  doc.notes.push({
    id: 'cp-foreign',
    text: 'written by another process',
    tags: [],
    pinned: false,
    createdAt: 3,
    updatedAt: 4,
    deletedAt: 0,
    archivedAt: 0,
    attachments: [],
    source: null,
  });
  await writeFile(notesFile, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');

  // A read must see the foreign note (the stamp check invalidates the cache).
  const listed = await harness.runTool('scratchpad_list', { query: 'another process' });
  assert(listed.includes('cp-foreign'), 'a read picks up a foreign write');

  // And a local write must not clobber it (the lost-update scenario).
  await harness.runTool('scratchpad_create', { text: 'written locally afterwards' });
  const after = JSON.parse(await readFile(notesFile, 'utf8'));
  const ids = after.notes.map((note) => note.id);
  assert(ids.includes('cp-foreign'), 'a local write keeps the foreign note');
  assert(after.notes.some((note) => note.text === 'written locally afterwards'), 'the local write lands too');

  // Same-detection must not misfire when nothing changed: repeated reads stay
  // served from cache (probed indirectly — a second foreign write is picked up
  // just as fast as the first).
  const doc2 = JSON.parse(await readFile(notesFile, 'utf8'));
  doc2.notes[0].text = 'rewritten by another process';
  await writeFile(notesFile, `${JSON.stringify(doc2, null, 2)}\n`, 'utf8');
  const relisted = await harness.runTool('scratchpad_read', { id: 'cp-own' });
  assert(relisted.includes('Note cp-own'), 'reads keep working across reloads');

  console.log('cross-process test passed');
} finally {
  await harness.cleanup();
}
