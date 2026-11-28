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

  console.log('limits test passed');
} finally {
  await harness.cleanup();
}
