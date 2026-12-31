import { createHarness, assert } from './helpers.mjs';

// Export is written as base64 JSON and import refuses anything larger than 100 MB
// of JSON. The export budget must therefore count the encoded form (plus JSON
// overhead), not just raw attachment bytes, or a backup that exports fine can
// never be restored. Missing attachment payloads must also be reported rather
// than silently dropped.
const harness = await createHarness();
try {
  const base = { createdAt: 1, updatedAt: 2 };
  const big = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { ...base, id: 'near-limit', text: 'big', attachments: [
      { id: 'att-near', storedName: 'near.bin', name: 'near.bin', type: 'application/octet-stream', kind: 'file', size: 76 * 1024 * 1024 },
    ] } },
  });
  assert(big.status === 200, 'the metadata-only near-limit note saves');
  const refused = await harness.request('GET', '/api/scratchpad/export');
  assert(refused.status === 413, '76 MiB of raw attachments is refused before base64 can exceed the 100 MB import cap');
  assert(JSON.stringify(refused.body).includes('attachments=0'), 'the refusal points at the text-only export');

  const dangling = { id: 'missing-payload', text: 'keep the text', ...base, attachments: [
    { id: 'att-gone', storedName: 'gone.bin', name: 'gone.bin', type: 'application/octet-stream', kind: 'file', size: 5 },
  ] };
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: dangling } });
  const exported = await harness.request('POST', '/api/scratchpad/export', { json: { ids: ['missing-payload'] } });
  assert(exported.status === 200, 'a selection containing a missing file still exports');
  const attachment = exported.body.notes[0].attachments[0];
  assert(attachment.missing === true && attachment.data === undefined, 'the export marks the unreadable attachment as missing');

  const target = await createHarness();
  try {
    const restored = await target.request('POST', '/api/scratchpad/import', { json: { document: exported.body } });
    assert(restored.status === 200, 'the export with a missing attachment imports');
    assert(restored.body.missingAttachments === 1, 'the import reports how many attachment payloads were missing');
    const listed = await target.request('GET', '/api/scratchpad/notes');
    const landed = listed.body.notes.find((note) => note.id === 'missing-payload');
    assert(landed && landed.text === 'keep the text' && landed.attachments.length === 0, 'the note text survives without a fabricated attachment');

    // A text-only export omits payloads on purpose; importing it is not a loss report.
    const textOnlyDoc = await harness.request('GET', '/api/scratchpad/export', { query: { attachments: '0', ids: 'missing-payload' } });
    assert(textOnlyDoc.status === 200, 'text-only export works');
    const reimport = await target.request('POST', '/api/scratchpad/import', { json: { document: textOnlyDoc.body } });
    assert(reimport.status === 200 && (reimport.body.missingAttachments ?? 0) === 0, 'a text-only backup is not reported as missing attachments');
  } finally {
    await target.cleanup();
  }

  console.log('export/import budget test passed');
} finally {
  await harness.cleanup();
}
