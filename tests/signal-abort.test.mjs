import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// request.signal / tool exec.signal penetrate queue and notes-lock waits, and
// abort without writing or waiting out the 5 s lock timeout.
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const harness = await createHarness();
try {
  const store = join(harness.dir, 'scratchpad');
  const lockFile = join(store, 'notes.json.lock');
  const NOTES = '/api/scratchpad/notes';

  // Drain the startup sweep through the same mutation queue so the tests
  // below own the lock from here on.
  await harness.request('POST', NOTES, {
    json: { note: { id: 'warm', text: 'warm', createdAt: 1, updatedAt: 1, attachments: [] } },
  });

  const holdLock = async () => {
    await mkdir(store, { recursive: true });
    await writeFile(lockFile, 'other:owner\n');
  };
  const releaseLock = () => rm(lockFile, { force: true });

  // 1. An HTTP save aborts while waiting for the notes lock.
  await holdLock();
  {
    const controller = new AbortController();
    const started = Date.now();
    const pending = harness.request('POST', NOTES, {
      signal: controller.signal,
      json: { note: { id: 'aborted-save', text: 'never saved', createdAt: 1, updatedAt: 2, attachments: [] } },
    });
    setTimeout(() => controller.abort(), 80);
    const answer = await pending;
    const elapsed = Date.now() - started;
    assert(answer.status === 499 && answer.body?.error?.code === 'scratchpad-aborted',
      `an aborted save answers 499 (got ${answer.status})`);
    assert(elapsed < 1500, `the lock wait aborts promptly (${elapsed} ms)`);
  }
  await releaseLock();
  await delay(60);
  let list = await harness.request('GET', NOTES);
  assert(!list.body.notes.some((note) => note.id === 'aborted-save'), 'the aborted save wrote nothing');

  // 2. A queued mutation aborts while an earlier one waits for the lock.
  await holdLock();
  {
    const first = harness.request('POST', NOTES, {
      json: { note: { id: 'first-save', text: 'first', createdAt: 1, updatedAt: 3, attachments: [] } },
    });
    await delay(60);
    const controller = new AbortController();
    const secondStarted = Date.now();
    const second = harness.request('POST', NOTES, {
      signal: controller.signal,
      json: { note: { id: 'second-save', text: 'second', createdAt: 1, updatedAt: 4, attachments: [] } },
    });
    setTimeout(() => controller.abort(), 60);
    const secondAnswer = await second;
    assert(secondAnswer.status === 499 && Date.now() - secondStarted < 1500,
      'a queued save aborts without waiting behind the blocked one');
    await releaseLock();
    const firstAnswer = await first;
    assert(firstAnswer.status === 200, 'the earlier save finishes once the lock is released');
  }
  list = await harness.request('GET', NOTES);
  assert(list.body.notes.some((note) => note.id === 'first-save'), 'the first save landed');
  assert(!list.body.notes.some((note) => note.id === 'second-save'), 'the aborted queued save did not land');

  // 3. Pre-aborted export and import are refused before doing any work.
  {
    const controller = new AbortController();
    controller.abort();
    const exported = await harness.request('GET', '/api/scratchpad/export', { signal: controller.signal });
    assert(exported.status === 499, 'a pre-aborted export answers 499');
    const imported = await harness.request('POST', '/api/scratchpad/import', {
      signal: controller.signal,
      json: { document: { format: 'dsh-scratchpad', notes: [{ id: 'x-1', text: 'x' }] } },
    });
    assert(imported.status === 499, 'a pre-aborted import answers 499');
  }

  // 4. An Agent tool leaves the lock wait on abort as well.
  await holdLock();
  {
    const controller = new AbortController();
    const started = Date.now();
    const tool = harness.runTool('scratchpad_create', { text: 'from tool' }, { signal: controller.signal });
    setTimeout(() => controller.abort(), 80);
    let rejected = null;
    try {
      await tool;
    } catch (error) {
      rejected = error;
    }
    assert(rejected !== null && (rejected.name === 'AbortError' || controller.signal.aborted), 'the tool rejects when aborted');
    assert(Date.now() - started < 1500, 'the tool lock wait aborts promptly');
  }
  await releaseLock();
  await delay(60);
  list = await harness.request('GET', NOTES);
  assert(!list.body.notes.some((note) => note.text === 'from tool'), 'the aborted tool wrote nothing');

  console.log('signal abort test passed');
} finally {
  await harness.cleanup();
}
