import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import * as plugin from '../index.js';
import { createHarness, assert } from './helpers.mjs';

// Config is a Standard Schema (Schemastery when the host supplies it, a small
// compatible fallback in isolated tests). Every tunable has a safe default and
// invalid values are rejected loudly.
// Schemastery schemas are callable functions (and carry ~standard); the
// isolated-test fallback is a plain object. Both satisfy Standard Schema.
assert(plugin.Config && (typeof plugin.Config === 'object' || typeof plugin.Config === 'function')
  && plugin.Config['~standard'], 'the Host plugin exports a Standard Schema Config');
const validated = await Promise.resolve(plugin.Config['~standard'].validate({}));
assert(validated && validated.value, 'an empty config validates and receives defaults');
assert(validated.value.maxAttachmentBytes === 25 * 1024 * 1024 && validated.value.maxTextLength === 1_000_000, 'default attachment and text limits are preserved');
assert(validated.value.pollIntervalMs === 4000 && validated.value.saveDelayMs === 300 && validated.value.toolTimeoutMs === 10000, 'default timing values are preserved');
const rejected = await Promise.resolve(plugin.Config['~standard'].validate({ maxTextLength: 1 })).then((result) => result, (error) => ({ issues: [{ message: String(error) }] }));
assert(Array.isArray(rejected.issues) && rejected.issues.length > 0, 'an out-of-range value is rejected by the schema');

const custom = {
  maxAttachmentBytes: 1024,
  maxTextLength: 1000,
  trashRetentionDays: 2,
  historyVersions: 2,
  snapshotKeep: 3,
  toolTimeoutMs: 5000,
  pollIntervalMs: 1500,
  saveDelayMs: 120,
};
const harness = await createHarness(null, custom);
try {
  const runtime = await harness.request('GET', '/api/scratchpad/config');
  assert(runtime.status === 200 && runtime.body.ok === true, 'the panel can read the runtime config');
  for (const [key, value] of Object.entries(custom)) {
    assert(runtime.body.config[key] === value, `runtime config exposes ${key}`);
  }
  const tools = Object.fromEntries(harness.tools.map((tool) => [tool.name, tool]));
  assert(harness.tools.every((tool) => tool.timeoutMs === 5000), 'every tool uses the configured timeout');

  const bigUpload = await harness.request('POST', '/api/scratchpad/files', {
    bytes: Buffer.alloc(2048, 7), query: { name: 'big.bin', type: 'application/octet-stream' },
  });
  assert(bigUpload.status === 413, 'the configured attachment limit is enforced on upload');

  const tooLong = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'too-long', text: 'x'.repeat(1001), createdAt: 1, updatedAt: 1, attachments: [] } },
  });
  assert(tooLong.status === 413, 'the configured text limit is enforced on save');
  const tooLongTool = await harness.runToolRaw('scratchpad_create', { text: 'x'.repeat(1001) }).catch((error) => error);
  assert(tooLongTool instanceof Error && tooLongTool.message.includes('1000'), 'the configured text limit is enforced on tools');

  const save = (text) => harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'cfg-history', text, createdAt: 1, updatedAt: 1, attachments: [] }, checkpoint: true } });
  await save('v1');
  await save('v2');
  await save('v3');
  await save('v4');
  const history = await harness.request('GET', '/api/scratchpad/notes/history', { query: { id: 'cfg-history' } });
  assert(history.body.history.length === 2, 'history keeps only the configured number of versions');
  assert(history.body.history[0].text === 'v3' && history.body.history[1].text === 'v2', 'history keeps the newest versions');

  const created = await harness.runToolRaw('scratchpad_create', { text: 'delete me' });
  const deleted = await harness.runToolRaw('scratchpad_delete', { id: created.id });
  assert(deleted.recoverableDays === 2, 'delete reports the configured retention period');

  // Snapshot rotation follows snapshotKeep.
  const snapshotsDir = join(harness.dir, 'scratchpad', 'snapshots');
  await mkdir(snapshotsDir, { recursive: true });
  for (let day = 1; day <= 6; day += 1) {
    await mkdir(join(snapshotsDir, '2026-02-0' + day + 'T00-00-00-000Z'), { recursive: true });
  }
  await harness.request('POST', '/api/scratchpad/import', {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'cfg-import', text: 'ok', createdAt: 1, updatedAt: 1 }] } },
  });
  await new Promise((resolve) => setTimeout(resolve, 150));
  const dirs = await readdir(snapshotsDir);
  assert(dirs.length === 3, `snapshot rotation keeps snapshotKeep folders (got ${dirs.length})`);
  console.log('config test passed');
} finally {
  await harness.cleanup();
}
