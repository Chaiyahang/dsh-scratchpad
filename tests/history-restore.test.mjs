import { createHarness, assert } from './helpers.mjs';

// Restoring an old version must record the version it replaces. The client
// sends the restore as a checkpoint save; inside the autosave burst window a
// plain save would be merged away and the overwritten text would vanish.
const harness = await createHarness();
try {
  const NOTES = '/api/scratchpad/notes';
  const HISTORY = '/api/scratchpad/notes/history';
  const MIN = 60 * 1000;
  const T0 = 1_800_000_000_000;
  const note = (text, updatedAt) => ({ id: 'restore-note', text, createdAt: 1, updatedAt, attachments: [], tags: [], pinned: false });
  const history = async () => (await harness.request('GET', HISTORY, { query: { id: 'restore-note' } })).body.history;

  await harness.request('POST', NOTES, { json: { note: note('v1', T0) } });
  await harness.request('POST', NOTES, { json: { note: note('v2', T0 + MIN) } });
  let items = await history();
  assert(items.length === 1 && items[0].text === 'v1', 'the autosaved edit recorded the starting text');

  // The same save without checkpoint is merged into the burst and loses v2;
  // the checkpointed restore keeps it.
  const restored = await harness.request('POST', NOTES, {
    json: { note: note('v1', T0 + 2 * MIN), checkpoint: true },
  });
  assert(restored.status === 200 && restored.body.note.text === 'v1', 'the old version is back in the note');
  items = await history();
  assert(items.length === 2 && items[0].text === 'v2' && items[1].text === 'v1',
    'restoring a version via checkpoint records the version it replaces');
  assert(restored.body.note.historyCount === 2, 'the save response carries the fresh history count');

  console.log('history restore test passed');
} finally {
  await harness.cleanup();
}
