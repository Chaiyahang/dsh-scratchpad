import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

const harness = await createHarness();
try {
  // Upload: an oversized body is rejected with 413 before anything is stored.
  const oversized = Buffer.alloc(25 * 1024 * 1024 + 1, 7);
  const big = await harness.request('POST', '/api/scratchpad/files', {
    query: { name: 'big.bin', type: 'application/octet-stream' },
    bytes: oversized,
  });
  assert(big.status === 413, 'an upload over 25 MB answers 413');
  let files = [];
  try {
    files = await import('node:fs/promises').then((fs) => fs.readdir(`${harness.dir}/scratchpad/files`));
  } catch {}
  assert(files.length === 0, 'a rejected upload stores no file');

  const within = Buffer.alloc(1024, 9);
  const ok = await harness.request('POST', '/api/scratchpad/files', {
    query: { name: 'small.bin', type: 'application/octet-stream' },
    bytes: within,
  });
  assert(ok.status === 200 && ok.body.attachment.storedName.endsWith('.bin'), 'an upload within the limit still stores');

  // Export: the in-memory base64 document refuses attachment payloads over the
  // 100 MB import budget, counted from recorded sizes without reading files.
  await harness.request('POST', '/api/scratchpad/notes', {
    json: {
      note: {
        id: 'limits-note',
        text: 'holds a huge attachment',
        createdAt: 1,
        updatedAt: 2,
        attachments: [{ id: 'att-huge', storedName: 'missing.bin', name: 'huge.bin', type: 'application/octet-stream', size: 101 * 1024 * 1024, kind: 'file' }],
      },
    },
  });
  const tooBig = await harness.request('GET', '/api/scratchpad/export');
  assert(tooBig.status === 413, 'an export over the attachment budget answers 413');
  assert(JSON.stringify(tooBig.body).includes('attachments=0'), 'the 413 names the text-only exit');

  const textOnly = await harness.request('GET', '/api/scratchpad/export', { query: { attachments: '0' } });
  assert(textOnly.status === 200 && textOnly.body.notes[0].attachments[0].data === undefined,
    'a text-only export skips the budget and omits payloads');

  // A selection is also an exit: the budget counts only the chosen notes.
  await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'small-note', text: 'light', createdAt: 1, updatedAt: 2, attachments: [] } },
  });
  const picked = await harness.request('POST', '/api/scratchpad/export', { json: { ids: ['small-note'] } });
  assert(picked.status === 200 && picked.body.notes.length === 1, 'an ids-filtered export under the budget answers');

  // Text cap: a refusal, never a silent cut. The panel keeps its full text
  // and sees why the save failed — and the way out.
  const NOTES = '/api/scratchpad/notes';
  const CAP = 1_000_000; // MAX_TEXT_LENGTH in index.js
  const textOf = async (id) => (await harness.request('GET', NOTES)).body.notes.find((note) => note.id === id).text;
  const log = { id: 'log-note', text: 'INFO worker heartbeat ok\n'.repeat(38_000), createdAt: 1, updatedAt: 1, attachments: [] };
  const pasted = await harness.request('POST', NOTES, { json: { note: log } });
  assert(pasted.status === 200 && await textOf('log-note') === log.text,
    `a pasted log of ${log.text.length} characters saves whole`);
  const refused = await harness.request('POST', NOTES, {
    json: { note: { ...log, id: 'long-note', text: 'x'.repeat(CAP + 1) } },
  });
  assert(refused.status === 413 && JSON.stringify(refused.body).includes(String(CAP)), 'a note over the text cap answers 413');
  assert(JSON.stringify(refused.body).includes('file attachment'), 'the refusal names the way out');
  assert((await harness.request('GET', NOTES)).body.notes.every((note) => note.id !== 'long-note'),
    'the refused note is not stored, truncated or otherwise');
  const failsWith = async (name, args, needle) => {
    const error = await harness.runTool(name, args).catch((thrown) => thrown);
    assert(error instanceof Error && String(error.message).includes(needle), `${name} refuses: ${needle}`);
  };
  await failsWith('scratchpad_create', { text: 'y'.repeat(CAP + 1) }, String(CAP));
  await failsWith('scratchpad_update', { id: 'small-note', text: 'y'.repeat(CAP + 1) }, String(CAP));
  await failsWith('scratchpad_update', { id: 'small-note', text: '   ' }, 'must not be empty');
  await failsWith('scratchpad_append', { id: 'small-note', text: 'z'.repeat(CAP) }, 'limit');
  assert(await textOf('small-note') === 'light', 'a refused tool call leaves the note as it was');

  // An oversized note that already exists (stored by a build before the cap
  // held at import) stays editable — it just must not grow.
  const bulky = 'b'.repeat(CAP + 500);
  const storeFile = join(harness.dir, 'scratchpad', 'notes.json');
  const stored = JSON.parse(await readFile(storeFile, 'utf8'));
  stored.notes.push({ id: 'bulky-note', text: bulky, tags: [], pinned: false, createdAt: 1, updatedAt: 1, deletedAt: 0, archivedAt: 0, attachments: [], source: null });
  await writeFile(storeFile, `${JSON.stringify(stored, null, 2)}\n`, 'utf8');
  assert(await textOf('bulky-note') === bulky, 'an oversized note read back from the store is served whole');
  const shorter = await harness.request('POST', NOTES, {
    json: { note: { id: 'bulky-note', text: bulky.slice(0, CAP), createdAt: 1, updatedAt: 3, attachments: [] } },
  });
  assert(shorter.status === 200, 'an oversized note can be saved shorter');
  const grown = await harness.request('POST', NOTES, {
    json: { note: { id: 'bulky-note', text: bulky.slice(0, CAP) + '!', createdAt: 1, updatedAt: 4, attachments: [] } },
  });
  assert(grown.status === 413, 'an oversized note cannot grow');

  // The cap holds where a backup enters too: an oversized note is left out
  // and counted, and the rest of the backup still merges.
  const IMPORT = '/api/scratchpad/import';
  const backup = { format: 'dsh-scratchpad', version: 1, notes: [
    { id: 'from-backup', text: 'b'.repeat(CAP + 1), attachments: [] },
    { id: 'fits-backup', text: 'fits', attachments: [] },
  ] };
  const partial = await harness.request('POST', IMPORT, { json: { document: backup } });
  assert(partial.status === 200 && partial.body.imported === 1 && partial.body.skipped === 1,
    'an oversized note in a backup is skipped and counted');
  assert((await harness.request('GET', NOTES)).body.notes.some((note) => note.id === 'fits-backup')
    && (await harness.request('GET', NOTES)).body.notes.every((note) => note.id !== 'from-backup'),
    'the skipped note is not stored, whole or cut; its neighbours merge');

  // A backup is bounded in files as well as in bytes: one attachment too
  // many refuses the whole import, staged files included.
  const filesDir = join(harness.dir, 'scratchpad', 'files');
  const filesBefore = (await readdir(filesDir)).length;
  const spray = Array.from({ length: 5001 }, (_, index) => ({ name: `f${index}.bin`, type: 'application/octet-stream', data: 'QQ==' }));
  const sprayed = await harness.request('POST', IMPORT, {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'spray-note', text: 'many', attachments: spray }] } },
  });
  assert(sprayed.status === 413 && JSON.stringify(sprayed.body).includes('5000'), 'an import with more than 5000 attachments answers 413');
  assert((await harness.request('GET', NOTES)).body.notes.every((note) => note.id !== 'spray-note'), 'a refused import merges nothing');
  assert((await readdir(filesDir)).length === filesBefore, 'a refused import leaves no file behind');

  // A time no Date can represent is replaced, not stored: one such note used
  // to make every list call throw.
  const far = await harness.request('POST', NOTES, {
    json: { note: { id: 'far-save', text: 'time check', createdAt: 1e16, updatedAt: 1e16, attachments: [] } },
  });
  assert(far.status === 200 && Number.isFinite(new Date(far.body.note.updatedAt).getTime()),
    'a save with an unrepresentable time stores a valid one');
  const farImport = await harness.request('POST', IMPORT, {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'far-import', text: 'time check too', createdAt: 1e16, updatedAt: 1e16, attachments: [] }] } },
  });
  assert(farImport.status === 200, 'an import with an unrepresentable time is accepted');
  const listed = await harness.runTool('scratchpad_list', { limit: 100 });
  assert(listed.includes('[far-save]') && listed.includes('[far-import]'), 'the list tool answers over notes that arrived with an unrepresentable time');
  const searched = await harness.runTool('scratchpad_search', { query: 'time check' });
  assert(searched.includes('[far-import]'), 'the search tool answers over them too');

  console.log('limits test passed');
} finally {
  await harness.cleanup();
}

// A valid JSON number can still be outside Date's range. Every timestamp a
// card formats must be normalized at the boundary so a bad import cannot make
// the archive, trash or history views throw RangeError.
{
  const stamps = await createHarness();
  try {
    const saved = await stamps.request('POST', '/api/scratchpad/notes', {
      json: {
        note: {
          id: 'time-bomb', text: 'huge stamps', createdAt: 1, updatedAt: 2,
          archivedAt: 1e300, deletedAt: 1e300, attachments: [],
        },
      },
    });
    assert(saved.status === 200, 'a note with out-of-range timestamps is accepted and normalized');
    assert(saved.body.note.archivedAt === 0 && saved.body.note.deletedAt === 0,
      'out-of-range archivedAt and deletedAt are replaced with 0');
    const listed = await stamps.request('GET', '/api/scratchpad/notes');
    const item = listed.body.notes.find((note) => note.id === 'time-bomb');
    assert(item && Number.isFinite(new Date(item.archivedAt).getTime()), 'the listed timestamps are valid Date inputs');
    // History is read from disk too; a hand-edited or old bad entry must not
    // reach the client's formatter.
    const dir = join(stamps.dir, 'scratchpad');
    await writeFile(join(dir, 'history.json'), JSON.stringify({ version: 1, entries: { 'time-bomb': [{ text: 'old', updatedAt: 1e300 }] } }), 'utf8');
    stamps.reload();
    const history = await stamps.request('GET', '/api/scratchpad/notes/history', { query: { id: 'time-bomb' } });
    assert(history.status === 200 && history.body.history.length === 1, 'bad history timestamps are still returned');
    assert(Number.isFinite(new Date(history.body.history[0].updatedAt).getTime()), 'history timestamps are normalized for the client');
  } finally {
    await stamps.cleanup();
  }
  console.log('limits (timestamp range) test passed');
}
