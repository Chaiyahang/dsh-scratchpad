import { createHarness, assert } from './helpers.mjs';

// Bulk tag operations run in one locked mutation instead of one HTTP save per
// note; the private marker stays guarded one note at a time.
const harness = await createHarness();
try {
  const save = (id, text, tags) => harness.request('POST', '/api/scratchpad/notes', { json: { note: { id, text, tags, createdAt: 1, updatedAt: 10, attachments: [] } } });
  await save('tag-a', 'a', ['work', 'keep']);
  await save('tag-b', 'b', ['work']);
  await save('tag-c', 'c', ['personal']);
  const before = (await harness.request('GET', '/api/scratchpad/notes')).body;
  const renamed = await harness.request('POST', '/api/scratchpad/tags/bulk', { json: { op: 'rename', tag: 'work', nextName: 'job' } });
  assert(renamed.status === 200 && renamed.body.changed === 2, 'bulk rename updates every live note carrying the tag');
  const afterRename = (await harness.request('GET', '/api/scratchpad/notes')).body;
  assert(afterRename.notes.filter((note) => note.tags.includes('job')).length === 2 && afterRename.notes.every((note) => !note.tags.includes('work')), 'the tag is renamed everywhere');
  assert(afterRename.notes.find((note) => note.id === 'tag-a').tags.includes('keep'), 'other tags are untouched');
  assert(afterRename.revision > before.revision, 'the bulk mutation bumps the store revision');

  const removed = await harness.request('POST', '/api/scratchpad/tags/bulk', { json: { op: 'remove', tag: 'keep' } });
  assert(removed.status === 200 && removed.body.changed === 1, 'bulk remove counts the changed notes');
  const afterRemove = (await harness.request('GET', '/api/scratchpad/notes')).body;
  assert(afterRemove.notes.every((note) => !note.tags.includes('keep')), 'the tag is removed everywhere');

  const privateAttempt = await harness.request('POST', '/api/scratchpad/tags/bulk', { json: { op: 'remove', tag: '私密' } });
  assert(privateAttempt.status === 400, 'the private marker cannot be changed in bulk');
  const privateRename = await harness.request('POST', '/api/scratchpad/tags/bulk', { json: { op: 'rename', tag: 'personal', nextName: 'private' } });
  assert(privateRename.status === 400, 'a bulk rename cannot add the private marker');
  console.log('bulk tags test passed');
} finally {
  await harness.cleanup();
}
