import { readFileSync } from 'node:fs';
import { createHarness, assert } from './helpers.mjs';

const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
assert(!source.includes('fetchRoutes'), 'routes are registered through the public fetch.register surface only');
assert(!source.includes('route watchdog'), 'no permanent route-watchdog polling timer remains');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const harness = await createHarness();
try {
  assert(harness.routes.size === 16, `one route per path (got ${harness.routes.size})`);
  assert(
    [...harness.routes.get('/api/scratchpad/notes').methods].sort().join(',') === 'GET,POST',
    'notes route carries GET and POST',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/files').methods].sort().join(',') === 'GET,POST',
    'files route carries GET and POST',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/files/thumb').methods].join(',') === 'POST',
    'the thumbnail route carries POST only',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/snapshots').methods].sort().join(',') === 'GET,POST',
    'the snapshots route carries GET and POST',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/config').methods].join(',') === 'GET',
    'the config route carries GET only',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/summary').methods].join(',') === 'GET',
    'the summary route carries GET only',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/snapshots/restore').methods].join(',') === 'POST',
    'the snapshot restore route carries POST only',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/tags/bulk').methods].join(',') === 'POST',
    'the bulk tag route carries POST only',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/notes/summary').methods].join(',') === 'GET',
    'the summary list route carries GET only',
  );
  assert(
    [...harness.routes.get('/api/scratchpad/notes/item').methods].join(',') === 'GET',
    'the note item route carries GET only',
  );
  assert(harness.warnings.length === 0, `no registration warnings (got ${harness.warnings.join(' | ')})`);

  const get = await harness.request('GET', '/api/scratchpad/notes');
  assert(get.status === 200 && Array.isArray(get.body.notes), 'GET notes dispatches');
  const save = await harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id: 'route-note', text: 'route check', createdAt: 1, updatedAt: 2, attachments: [] } },
  });
  assert(save.status === 200 && save.body.note.text === 'route check', 'POST notes dispatches');

  const unknown = await harness.request('PUT', '/api/scratchpad/notes');
  assert(unknown.status === 404, 'an undeclared method on a registered path answers 404');

  // A normal hot reload disposes the previous generation, whose route
  // disposers free the paths, then the new generation registers cleanly.
  const warningsBefore = harness.warnings.length;
  harness.reload();
  assert(harness.routes.size === 16, 'reload keeps exactly sixteen routes');
  assert(harness.warnings.length === warningsBefore, 'reload registers without warnings');
  const afterReload = await harness.request('GET', '/api/scratchpad/notes');
  assert(afterReload.status === 200, 'reloaded route still dispatches');

  // Overlapping generations (the old one still holding its routes for a
  // moment): the new generation does not touch private registry internals; it
  // retries through the public register() and lands once the old one disposes.
  const watchdogsBefore = harness.watchdogs.length;
  harness.reload({ dispose: false });
  assert(harness.watchdogs.length === watchdogsBefore + 1, 'a generation adds only its sweep interval, no route polling timer');
  assert(harness.warnings.length === warningsBefore, 'an overlapping reload does not fail the batch');
  harness.disposeStale();
  let restored = false;
  for (let attempt = 0; attempt < 40 && !restored; attempt += 1) {
    await delay(25);
    restored = harness.routes.size === 16;
  }
  assert(restored, 'the bounded retry registers every route after the retired generation lets go');
  const afterRetry = await harness.request('GET', '/api/scratchpad/notes');
  assert(afterRetry.status === 200 && Array.isArray(afterRetry.body.notes), 'the retried route dispatches');
  assert(harness.warnings.length === warningsBefore, 'the retry succeeds without warnings');

  console.log('routes test passed');
} finally {
  await harness.cleanup();
}
