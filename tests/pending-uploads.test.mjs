import { createHarness, assert } from './helpers.mjs';
import { readFile, writeFile, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const harness = await createHarness();
try {
  const filesDir = join(harness.dir, 'scratchpad', 'files');
  const pendingPath = join(harness.dir, 'scratchpad', 'pending-uploads.json');
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // 1. An upload is tracked in the persisted pending list.
  const up = await harness.request('POST', '/api/scratchpad/files', {
    query: { name: 'draft.png', type: 'image/png' },
    bytes: Buffer.from('imagedata'),
  });
  assert(up.status === 200, 'upload succeeds');
  const att = up.body.attachment;
  let pending = JSON.parse(await readFile(pendingPath, 'utf8'));
  assert(pending.some((entry) => entry.id === att.id), 'the upload is tracked in pending-uploads.json');

  // 2. A restarted host still serves the in-flight upload.
  harness.reload();
  const served = await harness.request('GET', '/api/scratchpad/files', { query: { id: att.id } });
  if (served.status !== 200) {
    const pendingNow = await readFile(pendingPath, 'utf8').catch((error) => `ERR ${error.code}`);
    const filesNow = await readdir(filesDir).catch((error) => `ERR ${error.code}`);
    throw new Error(`a restarted host still serves the in-flight upload (status=${served.status}, pending=${String(pendingNow).slice(0, 300)}, files=${JSON.stringify(filesNow)})`);
  }
  assert(true, 'a restarted host still serves the in-flight upload');

  // 3. The sweep reclaims an expired entry (and its file); fresh ones survive.
  const expiredName = 'expired123.bin';
  await writeFile(join(filesDir, expiredName), Buffer.from('old'));
  const raw = JSON.parse(await readFile(pendingPath, 'utf8'));
  raw.push({
    id: 'expired123', storedName: expiredName, name: 'old.bin', type: 'application/octet-stream',
    size: 3, kind: 'file', thumbName: null, savedAt: Date.now() - 25 * 60 * 60 * 1000,
  });
  await writeFile(pendingPath, `${JSON.stringify(raw)}\n`, 'utf8');
  harness.reload();
  let gone = false;
  for (let i = 0; i < 40 && !gone; i += 1) {
    await delay(50);
    try {
      await stat(join(filesDir, expiredName));
    } catch {
      gone = true;
    }
  }
  assert(gone, 'the sweep reclaims an expired upload');
  pending = JSON.parse(await readFile(pendingPath, 'utf8'));
  assert(pending.some((entry) => entry.id === att.id), 'the fresh upload survives the sweep');

  // 4. A note save referencing the attachment prunes the pending entry.
  await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'pending-note', text: 'kept', createdAt: 1, updatedAt: 2, attachments: [att] } },
  });
  // The two newest watchdog entries are the sweep interval and the route
  // watchdog (registered in that order); fire both so the sweep runs.
  harness.watchdogs.at(-2)();
  harness.watchdogs.at(-1)();
  let pruned = false;
  for (let i = 0; i < 40 && !pruned; i += 1) {
    await delay(50);
    pending = JSON.parse(await readFile(pendingPath, 'utf8'));
    pruned = !pending.some((entry) => entry.id === att.id);
  }
  assert(pruned, 'a note-referenced upload leaves the pending list');
  const kept = await stat(join(filesDir, att.storedName));
  assert(kept.size > 0, 'the referenced file itself stays');

  // 5. Deleting a pending file prunes its entry too.
  const up2 = await harness.request('POST', '/api/scratchpad/files', {
    query: { name: 'dropped.txt', type: 'text/plain' },
    bytes: Buffer.from('bye'),
  });
  const att2 = up2.body.attachment;
  const del = await harness.request('POST', '/api/scratchpad/files/delete', { json: { storedName: att2.storedName } });
  assert(del.status === 200, 'file delete answers');
  pending = JSON.parse(await readFile(pendingPath, 'utf8'));
  assert(!pending.some((entry) => entry.id === att2.id), 'a deleted pending file leaves the pending list');
  let fileGone = false;
  try {
    await stat(join(filesDir, att2.storedName));
  } catch {
    fileGone = true;
  }
  assert(fileGone, 'the deleted file is gone');

  console.log('pending uploads test passed');
} finally {
  await harness.cleanup();
}
