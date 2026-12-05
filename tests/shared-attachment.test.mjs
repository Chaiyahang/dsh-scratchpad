import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// Two notes can share one stored file: "save as note" reuses the attachment.
// A delete may take the file only once the last reference is gone, whichever
// route does the deleting.
const harness = await createHarness();
const NOTES = '/api/scratchpad/notes';
const FILES = '/api/scratchpad/files';
const DELETE = '/api/scratchpad/notes/delete';
const filesDir = join(harness.dir, 'scratchpad', 'files');
const notesFile = join(harness.dir, 'scratchpad', 'notes.json');
const DAY = 24 * 60 * 60 * 1000;
try {
  const upload = async (name) => (await harness.request('POST', FILES, {
    bytes: Buffer.from([1, 2, 3]), query: { name, type: 'image/png' },
  })).body.attachment;
  const save = (id, attachments, updatedAt = 1) => harness.request('POST', NOTES, {
    json: { note: { id, text: id, tags: [], pinned: false, createdAt: 1, updatedAt, attachments } },
  });
  const status = async (attachment) => (await harness.request('GET', FILES, { query: { id: attachment.id } })).status;
  const onDisk = async (attachment) => (await readdir(filesDir)).includes(attachment.storedName);
  const softThenForever = async (id) => {
    await harness.request('POST', DELETE, { json: { id } });
    await harness.request('POST', DELETE, { json: { id, permanent: true } });
  };
  /** Age a trashed note past the retention window and restart, so the startup sweep purges it. */
  const purgeAfterRestart = async (id) => {
    const doc = JSON.parse(await readFile(notesFile, 'utf8'));
    doc.notes.find((note) => note.id === id).deletedAt = Date.now() - 8 * DAY;
    await writeFile(notesFile, JSON.stringify(doc), 'utf8');
    harness.reload();
    await new Promise((resolve) => setTimeout(resolve, 200));
  };

  // "Delete forever" on one of the holders.
  const a = await upload('a.png');
  await save('a-original', [a], 1);
  await save('a-copy', [a], 2);
  await softThenForever('a-copy');
  assert(await status(a) === 200 && await onDisk(a), 'deleting one holder forever keeps a file another note still references');
  await softThenForever('a-original');
  assert(await status(a) === 404 && !(await onDisk(a)), 'the file goes once its last reference is deleted');

  // Emptying the trash.
  const b = await upload('b.png');
  await save('b-original', [b]);
  await save('b-copy', [b]);
  await harness.request('POST', DELETE, { json: { id: 'b-copy' } });
  await harness.request('POST', DELETE, { json: { emptyTrash: true } });
  assert(await status(b) === 200, 'emptying the trash keeps a file another note still references');
  await harness.request('POST', DELETE, { json: { id: 'b-original' } });
  await harness.request('POST', DELETE, { json: { emptyTrash: true } });
  assert(await status(b) === 404, 'the file goes when the last holder leaves the trash with it');

  // A re-import that swaps one holder's attachments.
  const c = await upload('c.png');
  await save('c-original', [c]);
  await save('c-copy', [c]);
  const swapped = await harness.request('POST', '/api/scratchpad/import', {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [
      { id: 'c-original', text: 'replaced', attachments: [{ id: 'c-new', name: 'new.bin', type: 'application/octet-stream', data: Buffer.from([9]).toString('base64') }] },
    ] } },
  });
  const fresh = (await harness.request('GET', NOTES)).body.notes.find((note) => note.id === 'c-original').attachments[0];
  assert(swapped.status === 200 && await status(c) === 200, 'an import keeps a superseded file another note still references');
  await softThenForever('c-copy');
  assert(await status(c) === 404 && await status(fresh) === 200, 'the superseded file goes with its last holder, the new one stays');

  // The retention sweep.
  const d = await upload('d.png');
  await save('d-original', [d]);
  await save('d-copy', [d]);
  await harness.request('POST', DELETE, { json: { id: 'd-copy' } });
  await purgeAfterRestart('d-copy');
  assert(await status(d) === 200, 'an expired trash entry keeps a file another note still references');
  await harness.request('POST', DELETE, { json: { id: 'd-original' } });
  await purgeAfterRestart('d-original');
  assert(await status(d) === 404, 'the file goes when the last holder expires');

  console.log('shared attachment test passed');
} finally {
  await harness.cleanup();
}
