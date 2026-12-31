import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// A snapshot that publishes while an attachment it promises is missing is a
// silent data-loss hole: the folder looks complete, yet restoring it loses the
// file. A missing attachment must fail the snapshot (the pre-import snapshot is
// best-effort, so the import itself still runs and logs the failure).
const harness = await createHarness();
try {
  const dir = join(harness.dir, 'scratchpad');
  const snapshotsDir = join(dir, 'snapshots');
  const dangling = {
    id: 'dangling-note', text: 'has a missing file', createdAt: 1, updatedAt: 2,
    attachments: [{ id: 'att-missing', storedName: 'missing.png', name: 'missing.png', type: 'image/png', kind: 'image', size: 10 }],
  };
  const saved = await harness.request('POST', '/api/scratchpad/notes', { json: { note: dangling } });
  assert(saved.status === 200, 'the dangling note is stored');
  const before = new Set(await readdir(snapshotsDir).catch(() => []));
  const imported = await harness.request('POST', '/api/scratchpad/import', {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'imported', text: 'ok', createdAt: 1, updatedAt: 1 }] } },
  });
  assert(imported.body?.ok === true, 'the import still completes when the pre-import snapshot cannot be built');
  await new Promise((resolve) => setTimeout(resolve, 150));
  const after = (await readdir(snapshotsDir)).filter((name) => !before.has(name));
  for (const name of after) {
    const doc = JSON.parse(await readFile(join(snapshotsDir, name, 'notes.json'), 'utf8'));
    assert(!doc.notes.some((note) => note.id === 'dangling-note'), `snapshot ${name} does not publish a note with a missing attachment`);
  }
  assert(harness.warnings.some((line) => line.includes('snapshot') && (line.includes('missing') || line.includes('could not capture'))),
    'the failed snapshot names the missing attachment');

  // Once the dangling reference is gone, the next forced snapshot succeeds.
  const cleaned = { ...dangling, attachments: [] };
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: cleaned } });
  await harness.request('POST', '/api/scratchpad/import', {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'imported-2', text: 'ok', createdAt: 1, updatedAt: 1 }] } },
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const dirs = await readdir(snapshotsDir);
  const good = dirs.filter((name) => name.endsWith('-pre-import'));
  assert(good.length >= 1, 'a complete snapshot is published once the missing reference is removed');
  const latest = good.sort().at(-1);
  const doc = JSON.parse(await readFile(join(snapshotsDir, latest, 'notes.json'), 'utf8'));
  assert(doc.notes.some((note) => note.id === 'dangling-note'), 'the complete snapshot carries the cleaned note');
  console.log('snapshot integrity test passed');
} finally {
  await harness.cleanup();
}
