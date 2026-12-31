import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

const harness = await createHarness();
const FILES = '/api/scratchpad/files';
try {
  let result = await harness.request('GET', '/api/scratchpad/notes');
  assert(result.status === 200 && result.body.notes.length === 0, 'starts with an empty store');

  const note = { id: 'note-a', text: '第一个想法\n- [ ] 待办', pinned: true, createdAt: 1000, updatedAt: 2000, attachments: [] };
  result = await harness.request('POST', '/api/scratchpad/notes', { json: { note } });
  assert(result.status === 200 && result.body.note.text === note.text, 'saves a note');

  const upload = await harness.request('POST', FILES, {
    bytes: Buffer.from([9, 8, 7, 6]),
    query: { name: 'shot.png', type: 'image/png' },
  });
  assert(upload.status === 200 && upload.body.attachment.kind === 'image', 'uploads an image attachment');
  const attachment = upload.body.attachment;

  result = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { ...note, updatedAt: 3000, attachments: [attachment] } },
  });
  assert(result.status === 200 && result.body.note.attachments.length === 1, 'saves the note with its attachment');

  result = await harness.request('GET', FILES, { query: { id: attachment.id } });
  assert(result.status === 200 && result.headers.get('content-type') === 'image/png', 'serves the attachment');
  assert(result.buffer.equals(Buffer.from([9, 8, 7, 6])), 'served bytes match the upload');

  // Only bitmap images render inline; anything that could execute script is
  // opaque bytes that download, and every file response is sandboxed.
  const hostile = await harness.request('POST', FILES, {
    bytes: Buffer.from('<script>alert(1)</script>'),
    query: { name: 'page.html', type: 'text/html' },
  });
  let served = await harness.request('GET', FILES, { query: { id: hostile.body.attachment.id } });
  assert(served.headers.get('content-type') === 'application/octet-stream', 'html attachments are served as opaque bytes');
  assert(served.headers.get('content-disposition')?.startsWith('attachment'), 'html attachments always download');
  assert(served.headers.get('content-security-policy') === 'sandbox', 'file responses carry a sandbox CSP');

  const svg = await harness.request('POST', FILES, {
    bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    query: { name: 'icon.svg', type: 'image/svg+xml' },
  });
  served = await harness.request('GET', FILES, { query: { id: svg.body.attachment.id } });
  assert(served.headers.get('content-type') === 'application/octet-stream', 'svg is served as opaque bytes');
  assert(served.headers.get('content-disposition')?.startsWith('attachment'), 'svg never renders inline on direct open');

  served = await harness.request('GET', FILES, { query: { id: attachment.id } });
  assert(served.headers.get('content-disposition')?.startsWith('inline'), 'bitmap images stay inline');
  served = await harness.request('GET', FILES, { query: { id: attachment.id, download: '1' } });
  assert(served.headers.get('content-disposition')?.startsWith('attachment'), 'download=1 forces a bitmap download');

  // Cache policy: a day, private, revalidated by a hash of the bytes. A
  // deleted attachment must not live on in the browser cache for a year.
  served = await harness.request('GET', FILES, { query: { id: attachment.id } });
  assert(served.headers.get('cache-control') === 'private, max-age=86400', 'an attachment is cached privately for a day, not immutably for a year');
  const etag = served.headers.get('etag');
  assert(/^"[A-Za-z0-9_-]{27}"$/.test(etag), 'an attachment carries a content-hash validator');
  const notModified = await harness.request('GET', FILES, { query: { id: attachment.id }, headers: { 'if-none-match': etag } });
  assert(notModified.status === 304 && notModified.buffer.byteLength === 0, 'a matching validator answers 304 without a body');
  const otherValidator = await harness.request('GET', FILES, { query: { id: attachment.id }, headers: { 'if-none-match': '"old"' } });
  assert(otherValidator.status === 200 && otherValidator.buffer.byteLength > 0, 'another validator still gets the bytes');

  await harness.request('POST', '/api/scratchpad/files/delete', { json: { storedName: hostile.body.attachment.storedName } });
  await harness.request('POST', '/api/scratchpad/files/delete', { json: { storedName: svg.body.attachment.storedName } });

  let output = await harness.runTool('scratchpad_create', {
    text: '标签测试',
    tags: ['工作', '工作', '  idea  ', '', 123, 'x'.repeat(40)],
  });
  const taggedId = /scratchpad note ([A-Za-z0-9-]+)/.exec(output)?.[1];
  assert(taggedId !== undefined, 'scratchpad_create accepts tags');

  output = await harness.runTool('scratchpad_read', { id: taggedId });
  assert(output.includes('Tags: 工作, idea, ' + 'x'.repeat(32)), 'read shows deduped, trimmed, capped tags');
  output = await harness.runTool('scratchpad_list', { tag: '工作' });
  assert(output.includes(taggedId), 'list filters by tag');
  output = await harness.runTool('scratchpad_list', { tag: 'missing' });
  assert(output.includes('No scratchpad note matches'), 'list reports an empty tag filter');

  result = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'tags-case', text: 'x', tags: ['a', 'A', ' b ', 'c', 'c'], createdAt: 1, updatedAt: 2, attachments: [] } },
  });
  assert(JSON.stringify(result.body.note.tags) === JSON.stringify(['a', 'b', 'c']), 'API dedupes tags case-insensitively');
  result = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'tags-cap', text: 'x', tags: Array.from({ length: 20 }, (_, i) => `t${i}`), createdAt: 1, updatedAt: 2, attachments: [] } },
  });
  assert(result.body.note.tags.length === 12, 'API caps tags at 12');

  output = await harness.runTool('scratchpad_append', { id: taggedId, text: '追加一段' });
  assert(output.includes('Appended'), 'scratchpad_append appends');
  output = await harness.runTool('scratchpad_update', { id: taggedId, text: '重写', tags: ['新标签'] });
  assert(output.includes('Updated'), 'scratchpad_update rewrites');
  let state = await harness.request('GET', '/api/scratchpad/notes');
  assert(state.body.notes.find((item) => item.id === taggedId).tags.join(',') === '新标签', 'update replaces tags');
  await harness.runTool('scratchpad_update', { id: taggedId, text: '再次重写' });
  state = await harness.request('GET', '/api/scratchpad/notes');
  assert(state.body.notes.find((item) => item.id === taggedId).tags.join(',') === '新标签', 'update without tags keeps them');

  const lean = await harness.request('GET', '/api/scratchpad/export', { query: { attachments: '0' } });
  assert(lean.status === 200 && lean.body.format === 'dsh-scratchpad', 'text-only export document');
  assert(lean.body.notes.flatMap((item) => item.attachments).every((item) => item.data === undefined), 'text-only export omits bytes');

  const full = await harness.request('GET', '/api/scratchpad/export');
  assert(full.headers.get('content-disposition')?.includes('scratchpad-'), 'export is a named download');
  assert(
    full.body.notes.flatMap((item) => item.attachments).some((item) => item.data === Buffer.from([9, 8, 7, 6]).toString('base64')),
    'full export embeds attachment bytes',
  );

  // Export filter: ids= picks just those notes, attachments included; unknown
  // ids are ignored and hostile tokens dropped by the id allowlist.
  const picked = await harness.request('GET', '/api/scratchpad/export', { query: { ids: 'note-a,does-not-exist,../etc' } });
  assert(picked.body.notes.length === 1 && picked.body.notes[0].id === 'note-a', 'export honors an ids filter');
  assert(picked.body.notes[0].attachments.length === 1, 'the filtered export still embeds attachments');
  const picked2 = await harness.request('GET', '/api/scratchpad/export', { query: { ids: ['note-a', 'tags-case'] } });
  assert(picked2.body.notes.length === 2 && picked2.body.notes.some((item) => item.id === 'tags-case'),
    'export accepts repeated ids params');

  // The panel's bulk export POSTs the ids — the channel carries bodies, not
  // always query strings.
  const posted = await harness.request('POST', '/api/scratchpad/export', { json: { ids: ['note-a'] } });
  assert(posted.status === 200 && posted.body.notes.length === 1 && posted.body.notes[0].id === 'note-a',
    'POST export filters by body ids');
  const postedBad = await harness.request('POST', '/api/scratchpad/export', { json: { ids: [] } });
  assert(postedBad.status === 400, 'a POST export without ids is refused');

  // "Export all" is an explicit flag, and only the literal true: an empty or
  // mangled selection never falls through to the whole store.
  const viaGet = await harness.request('GET', '/api/scratchpad/export');
  const everything = await harness.request('POST', '/api/scratchpad/export', { json: { all: true } });
  assert(everything.status === 200 && viaGet.status === 200 && everything.body.notes.length === viaGet.body.notes.length,
    'POST export with all: true matches the full GET export');
  assert((await harness.request('POST', '/api/scratchpad/export', { json: { all: 'yes' } })).status === 400,
    'only the literal true selects every note');

  for (const id of ['note-a', 'tags-case', 'tags-cap', taggedId]) {
    await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id } });
  }
  assert((await readdir(join(harness.dir, 'scratchpad', 'files'))).length === 1, 'a soft-deleted note keeps its attachment files for the grace period');

  result = await harness.request('POST', '/api/scratchpad/import', { json: { document: full.body } });
  assert(result.status === 200 && result.body.imported === 0 && result.body.skippedTrashed === full.body.notes.length,
    'a merge import keeps trashed notes deleted instead of resurrecting them');
  result = await harness.request('POST', '/api/scratchpad/import', { json: { mode: 'replace', document: full.body } });
  assert(result.status === 200 && result.body.imported === full.body.notes.length, 'a replace import restores the whole backup');
  state = await harness.request('GET', '/api/scratchpad/notes');
  assert(state.body.notes.length === full.body.notes.length, 'import restores every note');
  const restoredAttachment = state.body.notes.find((item) => item.id === 'note-a').attachments[0];
  result = await harness.request('GET', FILES, { query: { id: restoredAttachment.id } });
  assert(result.buffer.equals(Buffer.from([9, 8, 7, 6])), 'import restores attachment bytes');

  await harness.request('POST', '/api/scratchpad/import', { json: { document: full.body } });
  state = await harness.request('GET', '/api/scratchpad/notes');
  assert(state.body.notes.length === full.body.notes.length, 're-import replaces instead of duplicating');
  assert((await readdir(join(harness.dir, 'scratchpad', 'files'))).length === 1, 're-import cleans the superseded file');

  await harness.request('POST', '/api/scratchpad/import', {
    json: { document: { ...lean.body, notes: lean.body.notes.map((item) => ({ ...item, text: 'only text' })) } },
  });
  state = await harness.request('GET', '/api/scratchpad/notes');
  const leanNote = state.body.notes.find((item) => item.id === 'note-a');
  assert(leanNote.text === 'only text' && leanNote.attachments.length === 1, 'text-only import keeps the live attachment');

  result = await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: '../../etc/passwd', text: 'x' } } });
  assert(result.status === 400, 'rejects a malformed note id');
  result = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'escape', text: 'x', attachments: [{ id: 'a1', storedName: '../escape.png' }] } },
  });
  assert(result.body.note.attachments.length === 0, 'drops an attachment whose stored name escapes the data directory');
  result = await harness.request('POST', '/api/scratchpad/import', { json: { document: { format: 'other', notes: [] } } });
  assert(result.status === 400, 'rejects a foreign document');
  result = await harness.request('POST', '/api/scratchpad/import', { json: { document: { format: 'dsh-scratchpad', notes: [] } } });
  assert(result.status === 400, 'rejects an empty document');

  // A save carrying the updatedAt the client last saw must be refused when the
  // stored note moved on; the stored version rides along for resolution.
  const staleNote = (updatedAt, text) => ({ id: 'stale', text, createdAt: 1, updatedAt, attachments: [] });
  result = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: staleNote(10, 'v1'), baseUpdatedAt: 10 },
  });
  assert(result.status === 200, 'a save with a matching base creates the note');
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: staleNote(20, 'v2') } });
  result = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: staleNote(30, 'v3'), baseUpdatedAt: 10 },
  });
  assert(result.status === 409 && result.body.error?.code === 'scratchpad-conflict', 'a stale base is refused with 409');
  assert(result.body.note?.text === 'v2', 'the 409 body carries the stored version');
  state = await harness.request('GET', '/api/scratchpad/notes');
  assert(state.body.notes.find((item) => item.id === 'stale').text === 'v2', 'a refused save does not modify the store');
  result = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: staleNote(40, 'v4'), baseUpdatedAt: 20 },
  });
  assert(result.status === 200 && result.body.note.text === 'v4', 'saving against the current base succeeds');
  result = await harness.request('POST', '/api/scratchpad/notes', { json: { note: staleNote(50, 'v5') } });
  assert(result.status === 200 && result.body.note.text === 'v5', 'a save without a base stays unconditional');

  // Soft delete: the note leaves the panel and tools immediately, its files
  // stay on disk for the grace period, and a matching re-save restores it.
  const trashUpload = await harness.request('POST', FILES, { bytes: Buffer.from([3, 4]), query: { name: 't.bin', type: 'application/octet-stream' } });
  const trashNote = { id: 'trash-me', text: '回收站测试', createdAt: 1, updatedAt: 10, attachments: [trashUpload.body.attachment] };
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: trashNote } });
  result = await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'trash-me' } });
  assert(result.status === 200, 'deleting a note answers ok');
  state = await harness.request('GET', '/api/scratchpad/notes');
  assert(!state.body.notes.some((item) => item.id === 'trash-me'), 'a deleted note leaves the list');
  output = await harness.runTool('scratchpad_read', { id: 'trash-me' });
  assert(output.includes('No scratchpad note'), 'tools no longer see a deleted note');
  result = await harness.request('GET', FILES, { query: { id: trashUpload.body.attachment.id } });
  assert(result.status === 200, 'the attachment file survives the grace period');
  result = await harness.request('POST', '/api/scratchpad/notes', { json: { note: trashNote, baseUpdatedAt: 10 } });
  assert(result.status === 409 && result.body.error?.code === 'scratchpad-conflict', 'a stale editor save cannot resurrect a trashed note');
  state = await harness.request('GET', '/api/scratchpad/notes', { query: { view: 'trash' } });
  assert(state.body.notes.some((item) => item.id === 'trash-me'), 'the trashed note stays in the trash after a refused stale save');
  result = await harness.request('POST', '/api/scratchpad/notes', { json: { note: trashNote } });
  assert(result.status === 200 && result.body.note.deletedAt === 0, 're-saving restores the deleted note (undo)');
  state = await harness.request('GET', '/api/scratchpad/notes');
  assert(state.body.notes.some((item) => item.id === 'trash-me'), 'the restored note is back in the list');

  // The trash view lists soft-deleted notes; a permanent delete drops the files.
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'trash-me' } });
  result = await harness.request('GET', '/api/scratchpad/notes', { query: { view: 'trash' } });
  assert(result.body.notes.length === 1 && result.body.notes[0].id === 'trash-me', 'the trash view lists soft-deleted notes');
  state = await harness.request('GET', '/api/scratchpad/notes');
  assert(state.body.notes.some((item) => item.id === 'stale') && !state.body.notes.some((item) => item.id === 'trash-me'),
    'live and trash lists stay disjoint');
  const trashFilesBefore = (await readdir(join(harness.dir, 'scratchpad', 'files'))).length;
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'trash-me', permanent: true } });
  result = await harness.request('GET', '/api/scratchpad/notes', { query: { view: 'trash' } });
  assert(result.body.notes.length === 0, 'a permanent delete empties the trash entry');
  assert((await readdir(join(harness.dir, 'scratchpad', 'files'))).length === trashFilesBefore - 1,
    'a permanent delete removes the attachment files');

  // Empty the trash in one call: every soft-deleted note and its files go now.
  const binA = await harness.request('POST', FILES, { bytes: Buffer.from([1]), query: { name: 'a.bin', type: 'application/octet-stream' } });
  const binB = await harness.request('POST', FILES, { bytes: Buffer.from([2]), query: { name: 'b.bin', type: 'application/octet-stream' } });
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'trash-a', text: 'a', createdAt: 1, updatedAt: 2, attachments: [binA.body.attachment] } } });
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'trash-b', text: 'b', createdAt: 1, updatedAt: 2, attachments: [binB.body.attachment] } } });
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'trash-a' } });
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'trash-b' } });
  const liveFilesBefore = (await readdir(join(harness.dir, 'scratchpad', 'files'))).length;
  result = await harness.request('POST', '/api/scratchpad/notes/delete', { json: { emptyTrash: true } });
  assert(result.status === 200, 'emptying the trash answers ok');
  state = await harness.request('GET', '/api/scratchpad/notes', { query: { view: 'trash' } });
  assert(state.body.notes.length === 0, 'emptying the trash drops every trashed note');
  state = await harness.request('GET', '/api/scratchpad/notes');
  assert(state.body.notes.some((item) => item.id === 'stale'), 'live notes survive emptying the trash');
  assert((await readdir(join(harness.dir, 'scratchpad', 'files'))).length === liveFilesBefore - 2,
    'emptying the trash removes every trashed note\'s files');

  // Conditional list: a matching since short-circuits, a stale one returns all.
  const currentRevision = (await harness.request('GET', '/api/scratchpad/notes')).body.revision;
  const unchanged = await harness.request('GET', '/api/scratchpad/notes', { query: { since: String(currentRevision) } });
  assert(unchanged.status === 200 && unchanged.body.unchanged === true && unchanged.body.notes.length === 0,
    'a matching since answers a short unchanged body');
  result = await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'since-note', text: 'x', createdAt: 1, updatedAt: 1, attachments: [] } } });
  const stale = await harness.request('GET', '/api/scratchpad/notes', { query: { since: String(currentRevision) } });
  assert(stale.body.unchanged === undefined && stale.body.notes.some((item) => item.id === 'since-note'),
    'a stale since returns the full list with a fresh revision');
  const trashUnchanged = await harness.request('GET', '/api/scratchpad/notes', { query: { view: 'trash', since: String(stale.body.revision) } });
  assert(trashUnchanged.body.unchanged === true, 'the trash view honors since too');

  // Combined poll: one request carries the live list and the trash together.
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'since-note' } });
  const combined = await harness.request('GET', '/api/scratchpad/notes', { query: { include: 'trash' } });
  assert(!combined.body.notes.some((item) => item.id === 'since-note'), 'combined poll keeps trash out of the live list');
  assert(combined.body.trashed.some((item) => item.id === 'since-note'), 'combined poll carries the trash list');
  const combinedUnchanged = await harness.request('GET', '/api/scratchpad/notes', { query: { include: 'trash', since: String(combined.body.revision) } });
  assert(combinedUnchanged.body.unchanged === true, 'the combined poll honors since');

  // Thumb variant: upload main + thumb, link them, serve by variant.
  const mainUp = await harness.request('POST', FILES, { bytes: Buffer.from([9, 9]), query: { name: 'big.png', type: 'image/png' } });
  const thumbUp = await harness.request('POST', FILES, { bytes: Buffer.from([7]), query: { name: 'big.t.webp', type: 'image/webp' } });
  const thumbNote = { id: 'thumb-note', text: '带缩略图', createdAt: 1, updatedAt: 2, attachments: [{ ...mainUp.body.attachment, thumbName: thumbUp.body.attachment.storedName }] };
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: thumbNote } });
  const thumbServe = await harness.request('GET', FILES, { query: { id: mainUp.body.attachment.id, variant: 'thumb' } });
  assert(thumbServe.status === 200 && thumbServe.headers.get('content-type') === 'image/webp' && thumbServe.buffer.equals(Buffer.from([7])),
    'the thumb variant serves the thumbnail bytes');
  const mainServe = await harness.request('GET', FILES, { query: { id: mainUp.body.attachment.id } });
  assert(mainServe.buffer.equals(Buffer.from([9, 9])), 'the main file serves without the variant');

  console.log('notes test passed');
} finally {
  await harness.cleanup();
}
