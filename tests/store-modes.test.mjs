import { chmod, mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// A note may hold anything, so the store is private to the user: files 0600,
// directories 0700. New writes carry the modes themselves; a startup pass
// makes a store written by earlier builds (default umask) private as well.
if (process.platform === 'win32') {
  console.log('store modes test skipped: win32 has no POSIX modes');
  process.exit(0);
}

const harness = await createHarness();
const store = join(harness.dir, 'scratchpad');
const oldStamp = join(store, 'snapshots', '2026-01-01T00-00-00-000Z');
const mode = async (path) => (await stat(path)).mode & 0o777;
try {
  // A store left behind by an earlier build: 0755 directories, 0644 files.
  const legacy = {
    version: 1, revision: 0,
    notes: [{
      id: 'legacy', text: 'x', tags: [], pinned: false, createdAt: 1, updatedAt: 1, deletedAt: 0, archivedAt: 0,
      attachments: [{ id: 'att-legacy', name: 'legacy.png', type: 'image/png', size: 1, kind: 'image', storedName: 'legacy.png' }],
      source: null,
    }],
  };
  await mkdir(join(store, 'files'), { recursive: true });
  await mkdir(join(oldStamp, 'files'), { recursive: true });
  await writeFile(join(store, 'notes.json'), JSON.stringify(legacy), 'utf8');
  await writeFile(join(store, 'history.json'), '{"version":1,"entries":{}}', 'utf8');
  await writeFile(join(store, 'files', 'legacy.png'), Buffer.from([1]));
  await writeFile(join(oldStamp, 'notes.json'), '{}', 'utf8');
  for (const path of [store, join(store, 'files'), join(store, 'snapshots'), oldStamp, join(oldStamp, 'files')]) {
    await chmod(path, 0o755);
  }
  for (const path of [join(store, 'notes.json'), join(store, 'history.json'), join(store, 'files', 'legacy.png'), join(oldStamp, 'notes.json')]) {
    await chmod(path, 0o644);
  }

  harness.reload(); // the startup pass runs on every load
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert(await mode(store) === 0o700 && await mode(join(store, 'files')) === 0o700, 'existing store directories become private');
  assert(await mode(join(store, 'snapshots')) === 0o700 && await mode(oldStamp) === 0o700 && await mode(join(oldStamp, 'files')) === 0o700,
    'existing snapshot directories become private');
  assert(await mode(join(store, 'notes.json')) === 0o600 && await mode(join(store, 'history.json')) === 0o600, 'existing documents become private');
  assert(await mode(join(store, 'files', 'legacy.png')) === 0o600 && await mode(join(oldStamp, 'notes.json')) === 0o600,
    'existing attachment and snapshot files become private');

  // New writes carry the modes by themselves.
  const upload = (await harness.request('POST', '/api/scratchpad/files', {
    bytes: Buffer.from([2]), query: { name: 'new.bin', type: '' },
  })).body.attachment;
  assert(await mode(join(store, 'files', upload.storedName)) === 0o600, 'a new attachment is private on arrival');
  assert(await mode(join(store, 'pending-uploads.json')) === 0o600, 'the pending-uploads document is private');
  const save = (text, updatedAt) => harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'modes', text, createdAt: 1, updatedAt, attachments: [upload] } },
  });
  await save('v1', 1);
  await save('v2', 2);
  assert(await mode(join(store, 'notes.json')) === 0o600 && await mode(join(store, 'notes.json.bak')) === 0o600,
    'the document and its rotated backup are private');
  assert(await mode(join(store, 'history.json')) === 0o600, 'the history document stays private through a rewrite');

  // A snapshot (emptying the trash forces one) is private too.
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { emptyTrash: true } });
  const stamps = (await readdir(join(store, 'snapshots'))).filter((name) => name.endsWith('-pre-empty-trash')).sort();
  const snapshot = join(store, 'snapshots', stamps.at(-1));
  assert(await mode(snapshot) === 0o700 && await mode(join(snapshot, 'files')) === 0o700, 'a new snapshot directory is private');
  assert(await mode(join(snapshot, 'notes.json')) === 0o600, 'the snapshot document is private');

  console.log('store modes test passed');
} finally {
  await harness.cleanup();
}
