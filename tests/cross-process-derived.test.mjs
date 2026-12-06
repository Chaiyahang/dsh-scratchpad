import { createHarness, assert } from './helpers.mjs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Web and desktop share one data directory, so a second host process writes
// history.json and pending-uploads.json behind our caches exactly as it does
// notes.json. These documents used to be read once and written back whole.
const harness = await createHarness();
try {
  const NOTES = '/api/scratchpad/notes';
  const HISTORY = '/api/scratchpad/notes/history';
  const store = join(harness.dir, 'scratchpad');
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const save = (id, text, updatedAt) => harness.request('POST', NOTES, {
    json: { checkpoint: true, note: { id, text, createdAt: 1, updatedAt, attachments: [] } },
  });
  const historyOf = async (id) => (await harness.request('GET', HISTORY, { query: { id } })).body.history;

  // --- Note history ---
  // Two checkpointed saves leave the first text behind and warm our cache.
  await save('cp-hist', 'first draft', 2);
  await save('cp-hist', 'second draft', 3);
  const local = await historyOf('cp-hist');
  assert(local.length === 1 && local[0].text === 'first draft', 'the local note has its history');

  // Another host process creates a note of its own and edits it: the note lands
  // in notes.json, its earlier text in history.json, both behind our caches.
  const historyPath = join(store, 'history.json');
  const notesPath = join(store, 'notes.json');
  const notes = JSON.parse(await readFile(notesPath, 'utf8'));
  notes.notes.push({
    id: 'cp-foreign-note', text: 'a note from another process', tags: [], pinned: false,
    createdAt: 40, updatedAt: 50, deletedAt: 0, archivedAt: 0, attachments: [], source: null,
  });
  await writeFile(notesPath, `${JSON.stringify(notes, null, 2)}\n`, 'utf8');
  const doc = JSON.parse(await readFile(historyPath, 'utf8'));
  doc.entries['cp-foreign-note'] = [{ text: 'written by another process', updatedAt: 50 }];
  await writeFile(historyPath, `${JSON.stringify(doc)}\n`, 'utf8');

  const foreign = await historyOf('cp-foreign-note');
  assert(foreign.length === 1 && foreign[0].text === 'written by another process', 'a history read picks up a foreign entry');

  await save('cp-hist', 'third draft', 4);
  const after = JSON.parse(await readFile(historyPath, 'utf8'));
  assert(after.entries['cp-foreign-note']?.[0]?.text === 'written by another process',
    'a local history write keeps the foreign entry');
  assert(after.entries['cp-hist'].map((entry) => entry.text).join('|') === 'second draft|first draft',
    'the local entry is recorded too');

  // --- Pending uploads ---
  const filesDir = join(store, 'files');
  const pendingPath = join(store, 'pending-uploads.json');
  const upload = (name, payload) => harness.request('POST', '/api/scratchpad/files', {
    query: { name, type: 'image/png' },
    bytes: Buffer.from(payload),
  });
  const ours = await upload('ours.png', 'ours');
  assert(ours.status === 200, 'a local draft upload is tracked');

  // Another host process uploads a draft of its own: a file plus a pending entry.
  await writeFile(join(filesDir, 'foreign-draft.png'), Buffer.from('theirs'));
  const pending = JSON.parse(await readFile(pendingPath, 'utf8'));
  pending.push({
    id: 'foreign-draft', storedName: 'foreign-draft.png', name: 'theirs.png', type: 'image/png',
    size: 6, kind: 'image', thumbName: null, savedAt: Date.now(),
  });
  await writeFile(pendingPath, `${JSON.stringify(pending)}\n`, 'utf8');

  // The orphan sweep must see the foreign entry, or it deletes the other
  // process's draft as an unreferenced file.
  harness.watchdogs[0]();
  await delay(150);
  const files = await readdir(filesDir);
  assert(files.includes('foreign-draft.png'), 'the sweep spares another process\'s pending draft');
  assert(files.includes(ours.body.attachment.storedName), 'the local draft survives too');

  const second = await upload('second.png', 'second');
  const pendingAfter = JSON.parse(await readFile(pendingPath, 'utf8'));
  assert(pendingAfter.some((entry) => entry.id === 'foreign-draft'), 'a local pending write keeps the foreign entry');
  assert(pendingAfter.some((entry) => entry.id === second.body.attachment.id), 'the new local entry is persisted');

  console.log('cross-process derived documents test passed');
} finally {
  await harness.cleanup();
}
