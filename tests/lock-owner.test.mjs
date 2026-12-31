import { assert } from './helpers.mjs';
import { readFileSync } from 'node:fs';
import { mkdtemp, open, readFile, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The notes lock is the cross-process write gate. A slow holder whose lock
// was broken as stale and retaken must not remove the new owner's lock when
// it finally finishes — that would admit a third writer. And breaking a
// stale lock must itself be one-waiter-at-a-time. The gate is lifted out of
// index.js and run against real lock files, with the task standing in for the
// other process at the moment it takes over.
const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const start = source.indexOf('  /**\n   * Remove the notes lock once its holder is gone (its age says so).');
const end = source.indexOf('  /**\n   * Run one mutation against the live state', start);
if (start < 0 || end < 0) throw new Error('index.js lock markers not found');
const slice = source.slice(start, end);

const warnings = [];
const build = (lockFile, overrides = {}) => new Function(
  'ctx', 'baseDir', 'lockFile', 'breakFile', 'lockToken', 'NOTES_LOCK_TIMEOUT_MS', 'NOTES_LOCK_STALE_MS', 'FILE_MODE', 'DIR_MODE',
  'mkdir', 'open', 'stat', 'unlink', 'readFile', 'delay', 'throwIfAborted',
  `${slice}\nreturn { withNotesLock };`,
)(
  { logger: { warn: (line) => warnings.push(line) } },
  '.', lockFile, `${lockFile}.break`, 'me:token', overrides.timeoutMs ?? 2000, 15000, 0o600, 0o700,
  async () => {}, overrides.open ?? open, stat, unlink, readFile,
  (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  (signal) => { if (signal?.aborted) throw signal.reason ?? new Error('aborted'); },
);

const dir = await mkdtemp(join(tmpdir(), 'dsh-scratchpad-lock-'));
try {
  const lockFile = join(dir, 'notes.json.lock');
  const breakFile = `${lockFile}.break`;
  const exists = async (file) => stat(file).then(() => true, () => false);
  const readLock = () => readFile(lockFile, 'utf8').then((text) => text.trim(), (error) => `gone:${error.code}`);
  /** A handle whose token write fails, as on a full disk. */
  const muteToken = async (...args) => {
    const handle = await open(...args);
    return {
      writeFile: async () => { throw new Error('ENOSPC: no space left on device'); },
      stat: () => handle.stat(),
      close: () => handle.close(),
    };
  };

  // Held and released: the task sees the lock, and nothing stays behind.
  {
    const { withNotesLock } = build(lockFile);
    let held = null;
    const result = await withNotesLock(async (locked) => { held = locked; return 'done'; });
    assert(held === true && result === 'done', 'the task runs with the lock');
    assert((await readLock()).startsWith('gone:'), 'a held lock is released afterwards');
  }

  // Retaken mid-task: another process broke our lock as stale and made its own.
  {
    const { withNotesLock } = build(lockFile);
    await withNotesLock(async () => {
      await rm(lockFile);
      await writeFile(lockFile, 'other:owner\n', 'utf8');
    });
    assert((await readLock()) === 'other:owner', 'a lock retaken by another process is left in place');
    await rm(lockFile); // its owner releases it in its own time
  }

  // Gone mid-task: nothing to release, and no error.
  {
    const { withNotesLock } = build(lockFile);
    await withNotesLock(async () => { await rm(lockFile); });
    assert((await readLock()).startsWith('gone:'), 'a lock that vanished mid-task leaves nothing behind');
  }

  // Our own token never made it to disk: the open handle still proves ownership.
  {
    const { withNotesLock } = build(lockFile, { open: muteToken });
    await withNotesLock(async () => {
      assert((await readLock()) === '', 'the lock exists but carries no token');
    });
    assert((await readLock()).startsWith('gone:'), 'a lock whose token write failed is released by its inode');
  }

  // No token of ours, and the file is a newer one: it belongs to whoever came next.
  {
    const { withNotesLock } = build(lockFile, { open: muteToken });
    await withNotesLock(async () => {
      await rm(lockFile);
      await writeFile(lockFile, '', 'utf8');
    });
    assert((await readLock()) === '', 'an empty lock created by someone else is not removed');
    await rm(lockFile);
  }

  assert(warnings.length === 0, 'none of this degraded to unlocked mode');

  // A stale lock is broken — by one waiter at a time. While another breaker
  // holds the breaking lock, the stale lock stays: removing it now could take
  // the lock that breaker is about to create for itself. The waiter refuses
  // the write when its timeout expires instead of proceeding unlocked.
  {
    const { withNotesLock } = build(lockFile, { timeoutMs: 300 });
    await writeFile(lockFile, '99999');
    const stale = new Date(Date.now() - 60000);
    await utimes(lockFile, stale, stale);
    await writeFile(breakFile, '');
    let taskRan = false;
    const failure = await withNotesLock(async () => { taskRan = true; }).catch((error) => error);
    assert(failure instanceof Error && failure.message.includes('busy'), 'with another breaker at work the waiter fails closed as busy');
    assert(taskRan === false, 'the mutation does not run without the lock');
    assert((await readLock()) === '99999', 'a stale lock is left alone while another breaker is at work');
    assert(await exists(breakFile), "the other breaker's lock is not lifted while it is fresh");
    await rm(breakFile);
    assert(warnings.length === 1 && warnings[0].includes('stayed busy'), 'the timeout is logged once');
  }

  // A breaker that died leaves its lock behind; one that old is abandoned,
  // and the stale notes lock is broken on the pass that lifts it.
  {
    const { withNotesLock } = build(lockFile);
    const abandoned = new Date(Date.now() - 60000);
    await writeFile(breakFile, '');
    await utimes(breakFile, abandoned, abandoned);
    let held = null;
    const result = await withNotesLock(async (locked) => { held = locked; return 'done'; });
    assert(held === true && result === 'done', 'an abandoned breaking lock is lifted and the stale notes lock broken');
    assert(!(await exists(lockFile)) && !(await exists(breakFile)), 'the broken lock and the lifting breaker\'s own lock both leave nothing behind');
  }

  // A fresh lock is never mistaken for a stale one, breaker's lock or not.
  {
    const { withNotesLock } = build(lockFile, { timeoutMs: 300 });
    await writeFile(lockFile, 'live:owner\n');
    let taskRan = false;
    const failure = await withNotesLock(async () => { taskRan = true; }).catch((error) => error);
    assert(failure instanceof Error && failure.message.includes('busy') && taskRan === false, 'a fresh lock that stays busy makes the waiter fail closed');
    assert((await readLock()) === 'live:owner', 'a lock younger than the stale age is never removed');
    await rm(lockFile);
  }
  console.log('lock owner test passed');
} finally {
  await rm(dir, { recursive: true, force: true });
}
