import { gunzipSync } from 'node:zlib';
import { createHarness, assert } from './helpers.mjs';

// Large note-list responses compress when the caller accepts gzip; small or
// non-gzip callers keep the plain JSON path used by tests and older clients.
const harness = await createHarness();
try {
  const text = 'compressed note body '.repeat(200);
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'gzip-note', text, createdAt: 1, updatedAt: 1, attachments: [] } } });
  const plain = await harness.request('GET', '/api/scratchpad/notes');
  assert(plain.status === 200 && plain.headers.get('content-encoding') === null && plain.body.notes[0].text === text, 'a plain request receives uncompressed JSON');
  const zipped = await harness.request('GET', '/api/scratchpad/notes', { headers: { 'accept-encoding': 'gzip' } });
  assert(zipped.status === 200 && zipped.headers.get('content-encoding') === 'gzip', 'a gzip-accepting request receives a compressed body');
  assert(zipped.body === null, 'the raw compressed buffer is not JSON text');
  const decoded = JSON.parse(gunzipSync(zipped.buffer).toString('utf8'));
  assert(decoded.notes[0].id === 'gzip-note' && decoded.notes[0].text === text, 'the compressed response decodes to the same store');
  console.log('transport compression test passed');
} finally {
  await harness.cleanup();
}
