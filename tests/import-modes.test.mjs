import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// Import modes: merge never resurrects a note that sits in the trash, backups
// carry archivedAt, and replace makes the store match the backup exactly.
const harness = await createHarness();
try {
  const NOTES = '/api/scratchpad/notes';
  const DELETE = '/api/scratchpad/notes/delete';
  const IMPORT = '/api/scratchpad/import';
  const storeDir = join(harness.dir, 'scratchpad');
  const filesDir = join(storeDir, 'files');
  const stagingDir = join(storeDir, 'staging');
  const save = (note) => harness.request('POST', NOTES, { json: { note } });
  const snapshot = async () => (await harness.request('GET', NOTES, { query: { include: 'trash' } })).body;
  const listDir = (dir) => readdir(dir).catch(() => []);

  await save({ id: 'live-1', text: 'live v1', tags: ['a'], createdAt: 1, updatedAt: 10, attachments: [] });
  await save({ id: 'arch-1', text: 'archived v1', createdAt: 2, updatedAt: 20, archivedAt: 1700000000000, attachments: [] });
  await save({ id: 'trash-1', text: 'trash v1', createdAt: 3, updatedAt: 30, attachments: [] });
  await harness.request('POST', DELETE, { json: { id: 'trash-1' } });
  const before = await snapshot();
  const trashDeletedAt = before.trashed.find((note) => note.id === 'trash-1').deletedAt;
  assert(trashDeletedAt > 0, 'the note is in the trash before importing');

  // Export skips the trash and records archivedAt for archived notes.
  const exported = await harness.request('GET', '/api/scratchpad/export');
  assert(exported.status === 200, 'export answers');
  assert(exported.body.notes.length === 2 && !exported.body.notes.some((note) => note.id === 'trash-1'),
    'export skips trashed notes');
  assert(exported.body.notes.find((note) => note.id === 'arch-1').archivedAt === 1700000000000,
    'export carries archivedAt');
  assert(exported.body.notes.find((note) => note.id === 'live-1').archivedAt === 0,
    'live export carries archivedAt 0');

  const ghost = Buffer.from('resurrect file').toString('base64');
  const backup = {
    format: 'dsh-scratchpad',
    version: 1,
    notes: [
      { id: 'live-1', text: 'live v2', tags: ['b'], pinned: false, createdAt: 1, updatedAt: 40, archivedAt: 0, attachments: [] },
      {
        id: 'trash-1', text: 'resurrect attempt', createdAt: 3, updatedAt: 50, archivedAt: 0,
        attachments: [{ id: 'x', name: 'ghost.txt', type: 'text/plain', size: 14, kind: 'file', data: ghost }],
      },
      { id: 'new-1', text: 'new archived', createdAt: 5, updatedAt: 60, archivedAt: 12345, attachments: [] },
      { id: 'new-1', text: 'duplicate ignored', createdAt: 6, updatedAt: 61, archivedAt: 0, attachments: [] },
    ],
  };
  const filesBefore = await listDir(filesDir);
  const merged = await harness.request('POST', IMPORT, { json: { mode: 'merge', document: backup } });
  assert(merged.status === 200 && merged.body.mode === 'merge', 'merge import answers with its mode');
  assert(merged.body.imported === 2 && merged.body.skippedTrashed === 1 && merged.body.skipped === 1,
    `merge counts imported, trashed-kept and skipped duplicates (got ${JSON.stringify(merged.body)})`);
  const afterMerge = await snapshot();
  assert(afterMerge.notes.some((note) => note.id === 'live-1' && note.text === 'live v2'),
    'merge replaces a live same-id note');
  assert(afterMerge.notes.length === 1, 'the imported archived note stays out of the live list');
  assert(afterMerge.archived.some((note) => note.id === 'new-1' && note.archivedAt === 12345),
    'merge respects archivedAt from the backup');
  assert(afterMerge.archived.some((note) => note.id === 'arch-1'), 'merge leaves unrelated archived notes alone');
  const trashed = afterMerge.trashed.find((note) => note.id === 'trash-1');
  assert(afterMerge.trashed.length === 1 && trashed.text === 'trash v1' && trashed.deletedAt === trashDeletedAt,
    'merge does not resurrect a trashed note');
  assert((await listDir(filesDir)).length === filesBefore.length, 'a skipped trashed note never lands its attachment');
  assert((await listDir(stagingDir)).length === 0, 'staging is clean after merge');

  // Replace: the store becomes the backup. Trash is emptied except for notes
  // the backup itself restores; notes missing from the backup are removed.
  const replaceBackup = {
    format: 'dsh-scratchpad',
    version: 1,
    notes: [
      { id: 'keep-1', text: 'only one left', createdAt: 7, updatedAt: 70, archivedAt: 0, attachments: [] },
      { id: 'trash-1', text: 'restored via replace', createdAt: 3, updatedAt: 80, archivedAt: 999, attachments: [] },
    ],
  };
  const replaced = await harness.request('POST', IMPORT, { json: { mode: 'replace', document: replaceBackup } });
  assert(replaced.status === 200 && replaced.body.mode === 'replace', 'replace import answers with its mode');
  assert(replaced.body.imported === 2 && replaced.body.removed === 3 && replaced.body.skipped === 0,
    `replace counts imported and removed notes (got ${JSON.stringify(replaced.body)})`);
  const afterReplace = await snapshot();
  assert(afterReplace.notes.length === 1 && afterReplace.notes[0].id === 'keep-1',
    'replace leaves exactly the live notes in the backup');
  assert(afterReplace.archived.length === 1 && afterReplace.archived[0].id === 'trash-1'
    && afterReplace.archived[0].text === 'restored via replace' && afterReplace.archived[0].archivedAt === 999,
    'replace restores a trashed same-id note from the backup with its archived state');
  assert(afterReplace.trashed.length === 0, 'replace empties the old trash');
  const historyDoc = JSON.parse(await readFile(join(storeDir, 'history.json'), 'utf8'));
  for (const id of ['live-1', 'arch-1', 'new-1']) {
    assert(!Object.hasOwn(historyDoc.entries, id), `replace drops history of removed note ${id}`);
  }

  console.log('import modes test passed');
} finally {
  await harness.cleanup();
}
