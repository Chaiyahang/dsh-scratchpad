import { createHarness, assert } from './helpers.mjs';
import { spawn } from 'node:child_process';
import { readFile, writeFile, utimes, stat } from 'node:fs/promises';
import { join } from 'node:path';

const harness = await createHarness();
try {
  const NOTES = '/api/scratchpad/notes';
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  await harness.request('POST', NOTES, {
    json: { note: { id: 'lock-own', text: 'mine', createdAt: 1, updatedAt: 2, attachments: [] } },
  });
  const notesFile = join(harness.dir, 'scratchpad', 'notes.json');
  const lockFile = `${notesFile}.lock`;

  // A foreign host process holds the lock and rewrites notes.json underneath
  // us; our mutation must wait for the lock, then reload and preserve it.
  const childCode = `
    const { open, writeFile, rename, unlink } = require('node:fs/promises');
    const { readFileSync } = require('node:fs');
    const { join } = require('node:path');
    (async () => {
      let handle = null;
      for (;;) {
        try { handle = await open(${JSON.stringify(lockFile)}, 'wx'); break; }
        catch (error) { if (error.code !== 'EEXIST') throw error; await new Promise((r) => setTimeout(r, 10)); }
      }
      await handle.writeFile('foreign');
      // Hold the lock long enough for the main process to observe it.
      await new Promise((resolve) => setTimeout(resolve, 600));
      const doc = JSON.parse(readFileSync(${JSON.stringify(notesFile)}, 'utf8'));
      doc.notes.push({ id: 'lock-foreign', text: 'written while locked', tags: [], pinned: false, createdAt: 3, updatedAt: 4, deletedAt: 0, archivedAt: 0, attachments: [], source: null });
      const temp = ${JSON.stringify(notesFile)} + '.tmp';
      await writeFile(temp, JSON.stringify(doc, null, 2) + '\\n', 'utf8');
      await rename(temp, ${JSON.stringify(notesFile)});
      await unlink(${JSON.stringify(lockFile)});
      await handle.close();
      process.exit(0);
    })().catch((error) => { console.error(error); process.exit(1); });
  `;
  const child = spawn(process.execPath, ['-e', childCode], { stdio: ['ignore', 'ignore', 'pipe'] });
  let childError = '';
  child.stderr.on('data', (chunk) => {
    childError += chunk;
  });
  let childExit = null;
  const childDone = new Promise((resolve) => {
    child.on('exit', (code) => {
      childExit = code;
      resolve();
    });
  });

  // Wait until the foreign process actually holds the lock.
  let seen = false;
  for (let i = 0; i < 100 && !seen; i += 1) {
    try {
      await stat(lockFile);
      seen = true;
    } catch {
      await delay(20);
    }
  }
  assert(seen, `the foreign process grabbed the lock (exit=${childExit}, stderr=${childError.trim().slice(0, 300)})`);

  await harness.runTool('scratchpad_create', { text: 'written locally afterwards' });
  await childDone;

  const doc = JSON.parse(await readFile(notesFile, 'utf8'));
  const ids = doc.notes.map((note) => note.id);
  assert(ids.includes('lock-foreign'), 'the foreign write survives our locked mutation');
  assert(doc.notes.some((note) => note.text === 'written locally afterwards'), 'our mutation lands after the lock frees');

  // A crashed holder leaves a stale lock behind; the gate breaks it and proceeds.
  await writeFile(lockFile, '99999');
  const stale = new Date(Date.now() - 20000);
  await utimes(lockFile, stale, stale);
  await harness.runTool('scratchpad_create', { text: 'after stale lock' });
  const doc2 = JSON.parse(await readFile(notesFile, 'utf8'));
  assert(doc2.notes.some((note) => note.text === 'after stale lock'), 'a stale lock is broken and the mutation lands');
  let lockGone = false;
  try {
    await stat(lockFile);
  } catch {
    lockGone = true;
  }
  assert(lockGone, 'the lock file is released after the mutation');
  assert(!harness.warnings.some((line) => line.includes('stayed busy')), 'the lock never degraded to unlocked mode');

  console.log('notes lock test passed');
} finally {
  await harness.cleanup();
}
