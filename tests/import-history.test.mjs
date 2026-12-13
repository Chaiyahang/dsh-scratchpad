import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// A backup merged over notes that already exist replaces them one by one.
// Each replacement used to rewrite the whole history document — which grows
// with every note replaced — so a restore was quadratic: 800 notes took ten
// seconds, all of it under the notes lock. The entries are now collected in
// memory and the document is written once.
const harness = await createHarness();
try {
  const IMPORT = '/api/scratchpad/import';
  const HISTORY = '/api/scratchpad/notes/history';
  const COUNT = 800;
  const SIZE = 20_000;
  const historyFile = join(harness.dir, 'scratchpad', 'history.json');
  const backup = (fill) => ({
    format: 'dsh-scratchpad', version: 1,
    notes: Array.from({ length: COUNT }, (_, index) => ({ id: `batch-${index}`, text: fill.repeat(SIZE), attachments: [] })),
  });
  /** How many history.json files came into being while `run` was in flight. Each rewrite replaces the file, so a new inode is a rewrite. */
  const rewritesDuring = async (run) => {
    const before = new Set([await stat(historyFile).then((stats) => stats.ino, () => null)]);
    const seen = new Set();
    let watching = true;
    const sampler = (async () => {
      while (watching) {
        await stat(historyFile).then((stats) => seen.add(stats.ino), () => {});
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
    })();
    const result = await run();
    watching = false;
    await sampler;
    return { result, rewrites: [...seen].filter((ino) => !before.has(ino)).length };
  };

  const first = await harness.request('POST', IMPORT, { json: { document: backup('a') } });
  assert(first.status === 200 && first.body.imported === COUNT, 'the backup imports into an empty store');

  const replaced = await rewritesDuring(() => harness.request('POST', IMPORT, { json: { document: backup('b') } }));
  assert(replaced.result.status === 200 && replaced.rewrites === 1,
    `a replacing import rewrites the history document once, not once per note (${replaced.rewrites} rewrites)`);

  const doc = JSON.parse(await readFile(historyFile, 'utf8'));
  assert(Object.keys(doc.entries).length === COUNT, 'every replaced note has its history');
  assert(doc.entries['batch-0'].length === 1 && doc.entries['batch-0'][0].text === 'a'.repeat(SIZE),
    'each one keeps the text it had, as a single entry');
  const served = (await harness.request('GET', HISTORY, { query: { id: `batch-${COUNT - 1}` } })).body.history;
  assert(served.length === 1 && served[0].text === 'a'.repeat(SIZE), 'the history route serves what the batch recorded');

  // The same backup again replaces every note with its own text: nothing new
  // is recorded, so the document is not touched.
  const same = await rewritesDuring(() => harness.request('POST', IMPORT, { json: { document: backup('b') } }));
  assert(same.result.status === 200 && same.rewrites === 0, 'a re-import that changes no text leaves the history document alone');

  // A save outside an import still records and persists on its own.
  const saved = await harness.request('POST', '/api/scratchpad/notes', {
    json: { checkpoint: true, note: { id: 'batch-3', text: 'edited by hand', createdAt: 1, updatedAt: 9, attachments: [] } },
  });
  const after = (await harness.request('GET', HISTORY, { query: { id: 'batch-3' } })).body.history;
  assert(saved.status === 200 && after.length === 2 && after[0].text === 'b'.repeat(SIZE), 'an ordinary save after the batch records as before');

  console.log('import history test passed');
} finally {
  await harness.cleanup();
}
