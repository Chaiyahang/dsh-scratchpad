import { createHarness, assert } from './helpers.mjs';
import { chmod, readdir, utimes } from 'node:fs/promises';
import { join } from 'node:path';

// A store document that cannot be read for a reason other than corruption —
// a file held by a backup tool, an I/O error — used to be archived as
// "corrupt" and replaced by the backup or an empty store, so the next write
// silently overwrote a healthy file. Only bytes that fail to parse are
// corruption now; other read errors fail the request and leave the file alone.
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Root reads through any mode bit and Windows has no chmod: both are needed here.
const supported = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0;

const harness = await createHarness();
try {
  const NOTES = '/api/scratchpad/notes';
  const HISTORY = '/api/scratchpad/notes/history';
  const store = join(harness.dir, 'scratchpad');
  const notesFile = join(store, 'notes.json');
  const historyFile = join(store, 'history.json');
  const pendingFile = join(store, 'pending-uploads.json');
  const filesDir = join(store, 'files');
  const archives = async () => (await readdir(store)).filter((name) => name.includes('.corrupt-'));
  const save = (text, updatedAt) => harness.request('POST', NOTES, {
    json: { checkpoint: true, note: { id: 'io-note', text, createdAt: 1, updatedAt, attachments: [] } },
  });
  /**
   * Make a cached document stale and unreadable. No restart is involved: the
   * startup pass normalizes file modes, which would race the test. A new mtime
   * invalidates the cache instead, so the next read has to go to disk.
   */
  const jam = async (file) => {
    const later = new Date(Date.now() + 5000);
    await utimes(file, later, later);
    await chmod(file, 0o000);
  };
  const unjam = (file) => chmod(file, 0o600);

  await save('intact', 2);
  await save('intact, revised', 3);
  const draft = await harness.request('POST', '/api/scratchpad/files', {
    query: { name: 'draft.png', type: 'image/png' },
    bytes: Buffer.from('draft bytes'),
  });
  assert(draft.status === 200, 'a draft upload is tracked');

  if (!supported) {
    console.log('skipped: the unreadable-file cases need chmod and a non-root user');
  } else {
    // --- notes.json unreadable ---
    await jam(notesFile);
    try {
      const listed = await harness.request('GET', NOTES);
      assert(listed.status === 500, 'an unreadable store fails the request instead of starting empty');
      assert((await archives()).length === 0, 'an unreadable store is not archived as corrupt');
      assert(harness.warnings.some((line) => line.includes('EACCES')), 'the read error is logged with its cause');
      let refusal = null;
      await harness.runTool('scratchpad_create', { text: 'must not land' }).catch((error) => { refusal = error; });
      assert(refusal !== null && String(refusal.message).includes('EACCES'), 'a mutation against an unreadable store is refused');
    } finally {
      await unjam(notesFile);
    }
    const healed = await harness.request('GET', NOTES);
    assert(healed.status === 200 && healed.body.notes.some((note) => note.id === 'io-note' && note.text === 'intact, revised'),
      'the store reads again, intact, once the file is readable');
    assert(healed.body.notes.every((note) => note.text !== 'must not land'), 'the refused mutation never reached the store');

    // --- history.json unreadable: the save still lands, the file is kept ---
    await jam(historyFile);
    try {
      const saved = await save('intact, revised again', 4);
      assert(saved.status === 200, 'a save succeeds even when the history file cannot be read');
      assert(harness.warnings.some((line) => line.includes('could not record note history') && line.includes('EACCES')),
        'the history failure is logged with its cause');
      assert(!(await archives()).some((name) => name.startsWith('history.json')), 'an unreadable history file is not archived');
    } finally {
      await unjam(historyFile);
    }
    await save('intact, revised once more', 5);
    const items = (await harness.request('GET', HISTORY, { query: { id: 'io-note' } })).body.history;
    assert(items.some((entry) => entry.text === 'intact, revised again'), 'history is recorded again once the file is readable');

    // --- pending-uploads.json unreadable: the sweep stops instead of deleting drafts ---
    await jam(pendingFile);
    try {
      harness.watchdogs[0]();
      await delay(150);
      const files = await readdir(filesDir);
      assert(files.includes(draft.body.attachment.storedName),
        'the sweep spares a draft while the pending list cannot be read, rather than calling it an orphan');
      assert(harness.warnings.some((line) => line.includes('orphan sweep failed') && line.includes('EACCES')),
        'the aborted sweep is logged with its cause');
    } finally {
      await unjam(pendingFile);
    }
    const served = await harness.request('GET', '/api/scratchpad/files', { query: { id: draft.body.attachment.id } });
    assert(served.status === 200, 'the draft is served again once the pending list is readable');
    assert((await archives()).length === 0, 'no document was archived at any point');
  }

  console.log('io errors test passed');
} finally {
  await harness.cleanup();
}
