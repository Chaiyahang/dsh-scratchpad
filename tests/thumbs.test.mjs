import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// Only the panel's own upload makes a thumbnail. An image the Agent attached,
// or one an import brought in, had none — and the feed, which asks for the
// thumbnail route, then served and decoded the full image for every card.
// The panel now makes the missing thumbnail itself and files it here. It is
// cache, not content: the note keeps its text and its update time, so the
// feed keeps its order and an editor open on the note never conflicts.
const harness = await createHarness();
try {
  const NOTES = '/api/scratchpad/notes';
  const FILES = '/api/scratchpad/files';
  const THUMB = '/api/scratchpad/files/thumb';
  const upload = async (name, type, payload) => (await harness.request('POST', FILES, { query: { name, type }, bytes: Buffer.from(payload) })).body.attachment;
  const noteNow = async () => (await harness.request('GET', NOTES)).body;
  const fileThumb = (noteId, attachmentId, thumbName) => harness.request('POST', THUMB, { json: { id: noteId, attachmentId, thumbName } });

  const image = await upload('shot.png', 'image/png', 'full image bytes');
  const thumb = await upload('shot.t.webp', 'image/webp', 'thumbnail bytes');
  await harness.request('POST', NOTES, {
    json: { note: { id: 'thumb-note', text: 'unchanged', createdAt: 1, updatedAt: 5, attachments: [image] } },
  });
  const revision = (await noteNow()).revision;

  const set = await fileThumb('thumb-note', image.id, thumb.storedName);
  assert(set.status === 200 && set.body.applied === true, 'the thumbnail is filed');
  let note = (await noteNow()).notes[0];
  assert(note.attachments[0].thumbName === thumb.storedName, 'the image carries its thumbnail');
  assert(note.text === 'unchanged' && note.updatedAt === 5, 'the note is untouched: same text, same update time');
  assert((await noteNow()).revision === revision + 1, 'the revision moves, so another window picks the thumbnail up');

  const served = await harness.request('GET', FILES, { query: { id: image.id, variant: 'thumb' } });
  assert(served.status === 200 && served.headers.get('content-type') === 'image/webp' && served.buffer.toString() === 'thumbnail bytes',
    'the thumbnail route serves the thumbnail');
  assert(served.headers.get('content-security-policy') === 'sandbox', 'the thumbnail is served under the sandbox policy');
  const full = await harness.request('GET', FILES, { query: { id: image.id } });
  assert(full.buffer.toString() === 'full image bytes', 'the image itself is still served whole');

  const again = await fileThumb('thumb-note', image.id, thumb.storedName);
  assert(again.status === 200 && again.body.applied === false && (await noteNow()).revision === revision + 1,
    'filing the same thumbnail again changes nothing');

  // A thumbnail the note does not know is taken as a replacement.
  const other = await upload('shot.t.webp', 'image/webp', 'a better thumbnail');
  assert((await fileThumb('thumb-note', image.id, other.storedName)).body.applied === true
    && (await noteNow()).notes[0].attachments[0].thumbName === other.storedName, 'a new thumbnail replaces the old one');

  // Well-formed but answering nothing: no such note, no such attachment, a
  // file that is not an image, a note in the trash.
  // A save from a copy the panel held before the thumbnail was filed — the
  // image, without one — keeps it: the thumbnail is the Host's cache, not
  // something a save drops by omission.
  const document = await upload('doc.bin', 'application/octet-stream', 'bytes');
  const edited = await harness.request('POST', NOTES, {
    json: { note: { id: 'thumb-note', text: 'edited elsewhere in the meantime', createdAt: 1, updatedAt: 6, attachments: [image, document] } },
  });
  assert(edited.status === 200 && edited.body.note.attachments[0].thumbName === other.storedName,
    'a save that sends the image without its thumbnail keeps the filed one');
  for (const [label, payload] of [
    ['an unknown note', { id: 'no-such-note', attachmentId: image.id, thumbName: thumb.storedName }],
    ['an unknown attachment', { id: 'thumb-note', attachmentId: 'no-such-attachment', thumbName: thumb.storedName }],
    ['a file attachment', { id: 'thumb-note', attachmentId: document.id, thumbName: thumb.storedName }],
  ]) {
    const answer = await harness.request('POST', THUMB, { json: payload });
    assert(answer.status === 200 && answer.body.applied === false, `the route answers "not applied" for ${label}`);
  }
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'thumb-note' } });
  assert((await fileThumb('thumb-note', image.id, thumb.storedName)).body.applied === false, 'a note in the trash takes no thumbnail');
  await harness.request('POST', NOTES, {
    json: { note: { id: 'thumb-note', text: 'restored', createdAt: 1, updatedAt: 7, attachments: [image, document] } },
  });
  assert((await noteNow()).notes[0].attachments[0].thumbName === other.storedName, 'restoring the note from the trash keeps the thumbnail too');

  // Malformed input is a refusal, not a lookup.
  for (const [label, payload] of [
    ['a missing note id', { attachmentId: image.id, thumbName: thumb.storedName }],
    ['a missing attachment id', { id: 'thumb-note', thumbName: thumb.storedName }],
    ['a missing thumbnail name', { id: 'thumb-note', attachmentId: image.id }],
    ['a thumbnail name with a path', { id: 'thumb-note', attachmentId: image.id, thumbName: `../${thumb.storedName}` }],
    ['a note id with a path', { id: '../notes.json', attachmentId: image.id, thumbName: thumb.storedName }],
  ]) {
    const answer = await harness.request('POST', THUMB, { json: payload });
    assert(answer.status === 400, `the route refuses ${label}`);
  }

  // The filed thumbnail survives a restart and the sweep: the note references it.
  harness.reload();
  assert((await noteNow()).notes[0].attachments[0].thumbName === other.storedName, 'the filed thumbnail is on disk, not only in memory');
  // The two newest watchdog entries are the sweep interval and the route watchdog of the reloaded host.
  harness.watchdogs.at(-2)();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert((await readdir(join(harness.dir, 'scratchpad', 'files'))).includes(other.storedName), 'the sweep keeps a filed thumbnail');

  console.log('thumbnail route test passed');
} finally {
  await harness.cleanup();
}
