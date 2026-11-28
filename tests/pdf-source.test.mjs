import { createHarness, assert } from './helpers.mjs';

const harness = await createHarness();
try {
  const FILES = '/api/scratchpad/files';
  const upload = await harness.request('POST', FILES, { bytes: Buffer.from('%PDF-1.4 fake'), query: { name: 'doc.pdf', type: 'application/pdf' } });
  assert(upload.body.ok, 'pdf uploads');
  const served = await harness.request('GET', FILES, { query: { id: upload.body.attachment.id } });
  if (served.headers.get('content-type') !== 'application/pdf') {
    throw new Error(`pdf serves as application/pdf (status=${served.status}, body=${served.buffer.toString('utf8').slice(0, 120)})`);
  }
  assert(served.headers.get('content-type') === 'application/pdf', 'pdf serves as application/pdf');
  assert((served.headers.get('content-disposition') || '').startsWith('inline'), 'pdf is not forced to download');
  assert(served.headers.get('content-security-policy') === null, 'pdf skips the sandbox CSP so the viewer can spawn');
  const png = await harness.request('POST', FILES, { bytes: Buffer.from([1]), query: { name: 'a.png', type: 'image/png' } });
  const servedPng = await harness.request('GET', FILES, { query: { id: png.body.attachment.id } });
  assert(servedPng.headers.get('content-security-policy') === 'sandbox', 'images keep the sandbox CSP');

  await harness.runTool('scratchpad_create', { text: 'from the agent' });
  let list = await harness.request('GET', '/api/scratchpad/notes');
  assert(list.body.notes[0].source === 'agent', 'agent-created notes carry the source flag');
  const agentNote = list.body.notes[0];
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { ...agentNote, text: 'user edited' } } });
  list = await harness.request('GET', '/api/scratchpad/notes');
  assert(!list.body.notes[0].source, 'a panel save clears the flag');
  await harness.runTool('scratchpad_update', { id: agentNote.id, text: 'agent again' });
  list = await harness.request('GET', '/api/scratchpad/notes');
  assert(list.body.notes[0].source === 'agent', 'an agent update re-flags the note');

  // Metadata-only panel saves (pin/tags/attachments) keep the flag; only a
  // text rewrite hands authorship to the user.
  const sameText = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { ...list.body.notes[0], pinned: true } },
  });
  assert(sameText.status === 200, 'a metadata-only save succeeds');
  list = await harness.request('GET', '/api/scratchpad/notes');
  assert(list.body.notes[0].source === 'agent' && list.body.notes[0].pinned === true,
    'a metadata-only save keeps the Agent flag');
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { ...list.body.notes[0], text: 'now mine' } } });
  list = await harness.request('GET', '/api/scratchpad/notes');
  assert(!list.body.notes[0].source, 'a text rewrite clears the flag');
  console.log('pdf/source test passed');
} finally {
  await harness.cleanup();
}
