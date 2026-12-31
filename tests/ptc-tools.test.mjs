import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// DSH 0.4.1 defaults to PTC (programmatic tool calls): tool bodies return
// canonical JSON values, and output.render keeps the human-readable text.
const harness = await createHarness();
try {
  const created = await harness.runToolRaw('scratchpad_create', { text: 'first line\nsecond line', tags: ['work'], pinned: true });
  assert(created && typeof created === 'object' && typeof created.id === 'string', 'scratchpad_create returns a structured note object');
  assert(created.text === 'first line\nsecond line' && created.tags[0] === 'work' && created.pinned === true && created.archived === false, 'create exposes the stored fields');
  assert(typeof created.createdAt === 'string' && typeof created.updatedAt === 'string' && created.preview.includes('first line'), 'create exposes ISO times and a preview');
  const createText = await harness.runTool('scratchpad_create', { text: 'second note' });
  assert(typeof createText === 'string' && createText.startsWith('Created scratchpad note ') && createText.includes('second note'), 'create render keeps the readable text');

  const listed = await harness.runToolRaw('scratchpad_list', { limit: 10 });
  assert(listed && typeof listed === 'object' && Array.isArray(listed.notes), 'scratchpad_list returns a structured list');
  assert(listed.total === 2 && listed.shown === 2 && listed.notes.some((note) => note.id === created.id), 'list exposes total, shown and note summaries');
  const summary = listed.notes.find((note) => note.id === created.id);
  assert(summary.preview.includes('first line') && summary.tags[0] === 'work' && summary.attachmentCount === 0 && typeof summary.updatedAt === 'string', 'list note summaries carry preview, tags, counts and timestamps');
  assert(Array.isArray(listed.tags) && listed.tags.some((tag) => tag.tag === 'work' && tag.count === 1), 'list exposes the tag census as structured rows');
  const listText = await harness.runTool('scratchpad_list', { limit: 10 });
  assert(listText.includes('2 notes in the scratchpad') && listText.includes('[' + created.id + ']'), 'list render keeps the readable listing');

  const found = await harness.runToolRaw('scratchpad_search', { query: 'first' });
  assert(found && Array.isArray(found.notes) && found.total === 1 && found.shown === 1, 'scratchpad_search returns structured matches');
  assert(found.notes[0].id === created.id && Array.isArray(found.notes[0].snippets) && found.notes[0].snippets[0].includes('first'), 'search matches carry id and snippets');
  const missingSearch = await harness.runToolRaw('scratchpad_search', { query: 'no-such-word' });
  assert(missingSearch.total === 0 && missingSearch.shown === 0 && typeof missingSearch.message === 'string' && missingSearch.message.includes('No scratchpad note matches'), 'an empty search returns structured empty state with message');

  const read = await harness.runToolRaw('scratchpad_read', { id: created.id });
  assert(read && read.found === true && read.id === created.id && read.text === created.text && read.start === 0 && read.end === created.text.length && read.total === created.text.length, 'scratchpad_read returns structured text and offsets');
  assert(read.pinned === true && read.tags[0] === 'work' && Array.isArray(read.attachments), 'read exposes metadata and attachment metadata');
  const readMissing = await harness.runToolRaw('scratchpad_read', { id: 'missing-id' });
  assert(readMissing.found === false && typeof readMissing.message === 'string' && readMissing.text === '', 'read returns a structured not-found result');

  const appended = await harness.runToolRaw('scratchpad_append', { id: created.id, text: 'appended line' });
  assert(appended && appended.appended === true && appended.id === created.id && typeof appended.characters === 'number' && appended.characters === created.text.length + 1 + 'appended line'.length, 'append returns structured character count');
  const updated = await harness.runToolRaw('scratchpad_update', { id: created.id, text: 'rewritten', tags: ['new'] });
  assert(updated && updated.updated === true && updated.text === 'rewritten' && updated.tags[0] === 'new', 'update returns the canonical replacement');

  const localFile = join(harness.dir, 'attachment.txt');
  await writeFile(localFile, 'file bytes', 'utf8');
  const attached = await harness.runToolRaw('scratchpad_attach', { id: created.id, path: localFile, name: 'display.txt' });
  assert(attached && attached.attached === true && attached.id === created.id && attached.attachment && attached.attachment.name.includes('display.txt'), 'attach returns structured attachment metadata');
  const readAttached = await harness.runToolRaw('scratchpad_read', { id: created.id });
  assert(readAttached.attachments.length === 1 && readAttached.attachments[0].path.endsWith('.txt') && readAttached.attachments[0].size === 10, 'read exposes attachment path and size');

  const archived = await harness.runToolRaw('scratchpad_archive', { id: created.id });
  assert(archived && archived.archived === true && archived.id === created.id, 'archive returns structured state');
  const unarchived = await harness.runToolRaw('scratchpad_archive', { id: created.id, unarchive: true });
  assert(unarchived && unarchived.archived === false, 'unarchive returns structured state');
  const deleted = await harness.runToolRaw('scratchpad_delete', { id: created.id });
  assert(deleted && deleted.deleted === true && deleted.id === created.id, 'delete returns structured state');
  console.log('ptc structured tools test passed');
} finally {
  await harness.cleanup();
}
