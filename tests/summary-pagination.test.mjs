import { createHarness, assert } from './helpers.mjs';

// Summary pagination: the panel feed receives short excerpts and counts without
// loading every note body; full text is fetched per note on demand. The legacy
// /notes endpoint stays unchanged for tools and compatibility.
const harness = await createHarness();
try {
  const base = { createdAt: 1, updatedAt: 100, attachments: [] };
  const save = (id, text, extra = {}) => harness.request('POST', '/api/scratchpad/notes', { json: { note: { ...base, id, text, ...extra } } });
  await save('n-old', 'old note', { updatedAt: 50 });
  await save('n-pinned', 'pinned note', { updatedAt: 60, pinned: true });
  await save('n-long', 'x'.repeat(2500) + ' needle at the end', { updatedAt: 110, tags: ['work'] });
  await save('n-arch', 'archived note', { updatedAt: 70, archivedAt: 80 });
  await save('n-trash', 'trashed note', { updatedAt: 90 });
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'n-trash' } });

  const page1 = await harness.request('GET', '/api/scratchpad/notes/summary', { query: { view: 'notes', limit: 2, offset: 0 } });
  assert(page1.status === 200 && page1.body.ok === true, 'summary list answers');
  assert(page1.body.notes.length === 2 && page1.body.total === 3, 'summary list paginates and reports the total');
  assert(page1.body.notes[0].id === 'n-pinned' && page1.body.notes[1].id === 'n-long', 'summary sorting matches pinned then updatedAt');
  const summary = page1.body.notes.find((note) => note.id === 'n-long');
  assert(summary.text.length === 2000 && summary.textLength > 2000 && summary.excerptTruncated === true, 'summaries carry a bounded excerpt and the full length');
  assert(summary.tags[0] === 'work' && Array.isArray(summary.attachments), 'summaries carry tags and attachment metadata');
  assert(page1.body.counts.notes === 3 && page1.body.counts.archived === 1 && page1.body.counts.trashed === 1, 'summary list reports unfiltered view counts');
  assert(Array.isArray(page1.body.tags) && page1.body.tags.some((tag) => tag.tag === 'work'), 'summary list reports the tag census');
  assert(typeof page1.body.openTasks === 'number', 'summary list reports the open task count');

  const page2 = await harness.request('GET', '/api/scratchpad/notes/summary', { query: { view: 'notes', limit: 2, offset: 2 } });
  assert(page2.body.notes.length === 1 && page2.body.notes[0].id === 'n-old', 'the second page returns the remaining summary');

  const searched = await harness.request('GET', '/api/scratchpad/notes/summary', { query: { view: 'notes', terms: JSON.stringify(['needle']) } });
  assert(searched.body.notes.length === 1 && searched.body.notes[0].id === 'n-long', 'search matches full text beyond the stored excerpt');
  const phraseMiss = await harness.request('GET', '/api/scratchpad/notes/summary', { query: { view: 'notes', terms: JSON.stringify(['needle', 'missing']) } });
  assert(phraseMiss.body.notes.length === 0 && phraseMiss.body.total === 0, 'multiple terms use AND semantics');
  const tagged = await harness.request('GET', '/api/scratchpad/notes/summary', { query: { view: 'notes', tag: 'work' } });
  assert(tagged.body.notes.length === 1 && tagged.body.notes[0].id === 'n-long', 'summary list supports tag filtering');

  const archived = await harness.request('GET', '/api/scratchpad/notes/summary', { query: { view: 'archive' } });
  assert(archived.body.notes.length === 1 && archived.body.notes[0].id === 'n-arch', 'archive view returns archived summaries');
  const trashed = await harness.request('GET', '/api/scratchpad/notes/summary', { query: { view: 'trash' } });
  assert(trashed.body.notes.length === 1 && trashed.body.notes[0].id === 'n-trash', 'trash view returns trashed summaries');

  const full = await harness.request('GET', '/api/scratchpad/notes/summary', { query: { view: 'notes', full: '1', limit: 100 } });
  assert(full.body.notes.every((note) => typeof note.text === 'string' && note.text.length > 2000 || note.id !== 'n-long'), 'full=1 returns complete bodies for search/todo views');
  assert(full.body.notes.find((note) => note.id === 'n-long').text.includes('needle at the end'), 'full=1 carries the long body');

  const item = await harness.request('GET', '/api/scratchpad/notes/item', { query: { id: 'n-long' } });
  assert(item.status === 200 && item.body.note.text.includes('needle at the end'), 'the item endpoint returns the full note on demand');
  const missing = await harness.request('GET', '/api/scratchpad/notes/item', { query: { id: 'nope' } });
  assert(missing.status === 404, 'an unknown note item answers 404');
  console.log('summary pagination test passed');
} finally {
  await harness.cleanup();
}
