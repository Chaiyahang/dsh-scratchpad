import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// Snapshots are only useful if the panel can list and restore them. Restoring
// takes a pre-restore snapshot, puts the store back to the chosen generation,
// and relinks attachment files that were hard-deleted from the live folder.
const harness = await createHarness();
try {
  const upload = await harness.request('POST', '/api/scratchpad/files', { bytes: Buffer.from('attachment-bytes'), query: { name: 'keep.txt', type: 'text/plain' } });
  assert(upload.status === 200, 'the attachment uploads');
  const attachment = upload.body.attachment;
  await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'snap-v1', text: 'version one', createdAt: 1, updatedAt: 10, attachments: [attachment] } },
  });
  const imported = await harness.request('POST', '/api/scratchpad/import', {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'snap-v2', text: 'later addition', createdAt: 2, updatedAt: 20 }] } },
  });
  assert(imported.body.ok === true, 'an import forces a pre-import snapshot');
  await new Promise((resolve) => setTimeout(resolve, 120));

  const listed = await harness.request('GET', '/api/scratchpad/snapshots');
  assert(listed.status === 200 && Array.isArray(listed.body.snapshots), 'the snapshots route lists snapshot folders');
  const preImport = listed.body.snapshots.find((item) => item.name.endsWith('-pre-import'));
  assert(preImport && preImport.notes >= 1 && preImport.name, 'the list exposes the pre-import snapshot and its note count');
  assert(listed.body.count === listed.body.snapshots.length, 'the count matches the listed snapshots');

  // Remove the live attachment copy: the snapshot hard link must bring it back.
  const liveFile = join(harness.dir, 'scratchpad', 'files', attachment.storedName);
  await rm(liveFile);
  const restored = await harness.request('POST', '/api/scratchpad/snapshots/restore', { json: { name: preImport.name } });
  assert(restored.status === 200 && restored.body.ok === true, 'restoring a snapshot succeeds');
  const live = await harness.request('GET', '/api/scratchpad/notes');
  assert(live.body.notes.length === 1 && live.body.notes[0].id === 'snap-v1' && live.body.notes[0].text === 'version one', 'the store returns to the snapshot notes');
  assert((await stat(liveFile)).isFile(), 'the missing attachment file is relinked from the snapshot');
  assert((await readFile(liveFile, 'utf8')) === 'attachment-bytes', 'the restored attachment has its original bytes');
  assert(harness.warnings.some((line) => line.includes('pre-change snapshot failed')), 'a missing live attachment makes the best-effort pre-restore snapshot fail loudly');
  const secondRestore = await harness.request('POST', '/api/scratchpad/snapshots/restore', { json: { name: preImport.name } });
  assert(secondRestore.status === 200, 'restoring again with a complete live store succeeds');
  const afterRestore = await harness.request('GET', '/api/scratchpad/snapshots');
  assert(afterRestore.body.snapshots.some((item) => item.name.endsWith('-pre-restore')), 'restoring takes a pre-restore snapshot of the current store');

  const badName = await harness.request('POST', '/api/scratchpad/snapshots/restore', { json: { name: '../notes.json' } });
  assert(badName.status === 400, 'a path traversal snapshot name is refused');
  const missing = await harness.request('POST', '/api/scratchpad/snapshots/restore', { json: { name: '2026-01-01T00-00-00-000Z-missing' } });
  assert(missing.status === 404, 'an unknown snapshot answers 404');
  console.log('snapshot restore test passed');
} finally {
  await harness.cleanup();
}
