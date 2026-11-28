import { createHarness, assert } from './helpers.mjs';

const harness = await createHarness();
try {
  const note = (id, text, extra = {}) => ({
    json: { note: { id, text, createdAt: 1, updatedAt: 2, attachments: [], ...extra } },
  });
  await harness.request('POST', '/api/scratchpad/notes', note('md-live', 'live note'));
  await harness.request('POST', '/api/scratchpad/notes', note('md-empty', ''));
  await harness.request('POST', '/api/scratchpad/notes', note('md-archived', 'archived note', { archivedAt: 5 }));

  // The panel sends section labels in its own language (DICTS strings).
  const zh = await harness.request('POST', '/api/scratchpad/export-md', {
    json: { labels: { title: '便签', archive: '归档', empty: '（空）' } },
  });
  assert(zh.status === 200, 'export-md answers');
  const zhText = zh.buffer.toString('utf8');
  assert(zhText.startsWith('# 便签'), 'the document title uses the zh label');
  assert(zhText.includes('# 归档'), 'the archive section uses the zh label');
  assert(zhText.includes('（空）'), 'empty notes carry the zh placeholder');
  assert(zhText.includes('live note') && zhText.includes('archived note'), 'live and archived notes both export');

  const en = await harness.request('POST', '/api/scratchpad/export-md', {
    json: { labels: { title: 'Scratchpad', archive: 'Archive', empty: '(empty)' } },
  });
  const enText = en.buffer.toString('utf8');
  assert(enText.startsWith('# Scratchpad') && enText.includes('# Archive') && enText.includes('(empty)'),
    'en labels export as given');

  // A bare API call (no labels) falls back to the English defaults.
  const fallback = await harness.request('POST', '/api/scratchpad/export-md', { json: {} });
  const fallbackText = fallback.buffer.toString('utf8');
  assert(fallbackText.startsWith('# Scratchpad') && fallbackText.includes('# Archive') && fallbackText.includes('(empty)'),
    'a labelless call falls back to English defaults');

  // A hostile label collapses to one heading-safe line, never a second heading
  // or a blockquote injection.
  const hostile = await harness.request('POST', '/api/scratchpad/export-md', {
    json: { labels: { archive: '# injected\n> quoted' } },
  });
  const hostileText = hostile.buffer.toString('utf8');
  assert(hostileText.includes('# injected quoted'), 'a hostile label collapses to one sanitized line');
  assert((hostileText.match(/^# /gm) || []).length === 2, 'the document keeps exactly the title and archive headings');

  // Garbage labels fall back per-entry.
  const garbage = await harness.request('POST', '/api/scratchpad/export-md', {
    json: { labels: { title: 42, archive: '   ', empty: null } },
  });
  const garbageText = garbage.buffer.toString('utf8');
  assert(garbageText.startsWith('# Scratchpad') && garbageText.includes('# Archive') && garbageText.includes('(empty)'),
    'non-string and blank labels fall back individually');

  console.log('export-md test passed');
} finally {
  await harness.cleanup();
}
