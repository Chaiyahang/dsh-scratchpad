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

  // An oversized note that already exists (an old import) stays editable —
  // it just must not grow.
  const bulky = 'b'.repeat(CAP + 500);
  const imported = await harness.request('POST', '/api/scratchpad/import', {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'bulky-note', text: bulky, attachments: [] }] } },
  });
  assert(imported.status === 200 && await textOf('bulky-note') === bulky, 'an import brings an oversized note across intact');
  const shorter = await harness.request('POST', NOTES, {
    json: { note: { id: 'bulky-note', text: bulky.slice(0, CAP), createdAt: 1, updatedAt: 3, attachments: [] } },
  });
  assert(shorter.status === 200, 'an oversized note can be saved shorter');
  const grown = await harness.request('POST', NOTES, {
    json: { note: { id: 'bulky-note', text: bulky.slice(0, CAP) + '!', createdAt: 1, updatedAt: 4, attachments: [] } },
  });
  assert(grown.status === 413, 'an oversized note cannot grow');

  console.log('limits test passed');
} finally {
  await harness.cleanup();
}
