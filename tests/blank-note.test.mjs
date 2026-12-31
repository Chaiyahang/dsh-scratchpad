import { readFileSync } from 'node:fs';
import { createHarness, assert } from './helpers.mjs';

// Only the trash is emptied for good. A live note with content takes the
// soft path even when a caller asks for a permanent delete, so nothing skips
// the 7-day safety net: the panel used to hard-delete a note the moment its
// text was blanked, taking the version history with it.
const harness = await createHarness();
const NOTES = '/api/scratchpad/notes';
const DELETE = '/api/scratchpad/notes/delete';
const HISTORY = '/api/scratchpad/notes/history';
try {
  const save = (id, text, updatedAt, extra = {}) => harness.request('POST', NOTES, {
    json: { note: { id, text, createdAt: 1, updatedAt, attachments: [], ...extra } },
  });
  const placeOf = async (id) => {
    const all = (await harness.request('GET', NOTES, { query: { include: 'trash' } })).body;
    if (all.trashed.some((note) => note.id === id)) return 'trash';
    return [...all.notes, ...all.archived].some((note) => note.id === id) ? 'live' : 'gone';
  };
  const versions = async (id) => ((await harness.request('GET', HISTORY, { query: { id } })).body.history || []).length;

  await save('live', 'first draft', 1);
  await save('live', 'second draft', 2);
  assert(await versions('live') === 1, 'the note has a recorded version before anything is deleted');
  let result = await harness.request('POST', DELETE, { json: { id: 'live', permanent: true } });
  assert(result.status === 200 && await placeOf('live') === 'trash', 'a permanent delete on a live note lands in the trash instead');
  assert(await versions('live') === 1, 'the soft path keeps the version history');
  result = await save('live', 'second draft', 3);
  assert(result.status === 200 && await placeOf('live') === 'live', 'the note can be restored from the trash');

  // Content is more than text.
  await save('tagged', '', 1, { tags: ['keep'] });
  await harness.request('POST', DELETE, { json: { id: 'tagged', permanent: true } });
  assert(await placeOf('tagged') === 'trash', 'a live note holding only a tag is not removed for good');

  // An empty live note holds nothing and may go; an unknown id is a no-op.
  await save('blank', '', 1);
  await harness.request('POST', DELETE, { json: { id: 'blank', permanent: true } });
  assert(await placeOf('blank') === 'gone', 'an empty live note is removed for good');
  result = await harness.request('POST', DELETE, { json: { id: 'never-stored', permanent: true } });
  assert(result.status === 200, 'a permanent delete of an unknown id answers ok');
} finally {
  await harness.cleanup();
}

// The panel side: flush() is what turns a blanked note into a delete. A draft
// that never reached the Host is discarded; a note that was stored is
// trashed, with the same undo banner as a card delete.
{
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const start = source.indexOf('      const flushBody = useCallback(async (checkpoint) => {');
  const end = source.indexOf('      const scheduleSave = useCallback(', start);
  if (start < 0 || end < 0) throw new Error('client.js flush markers not found');
  const blank = (id) => ({ id, text: '', tags: [], attachments: [], updatedAt: 9 });

  /** flush() with its collaborators stubbed; `calls` records the side effects. */
  const build = (syncedBase, snapshot) => {
    const calls = [];
    const refs = { pendingRef: { current: null }, editorRef: { current: { id: null } } };
    const flush = new Function('useCallback', 'serializeSave', 'pendingRef', 'editorRef', 'baseRef', 'revisionRef', 'dirtyRef', 'draftTimerRef', 'trashTimerRef',
      'updateEditor', 'setNotes', 'setConflict', 'setTrash', 'setTrashed', 'setSaveState', 'setNotice', 'clearDraft', 'emptyEditor',
      'deleteNoteRemote', 'saveNoteRemote', 'fetchSnapshot', 'applyToNotes', 'sortByDeleted', 'UNDO_DELAY_MS', 'window',
      `${source.slice(start, end)}\nreturn flush;`)(
      (fn) => fn, (task) => task(), refs.pendingRef, refs.editorRef, { current: syncedBase }, { current: 9 }, { current: false }, { current: 0 }, { current: 0 },
      () => {}, () => {}, () => {}, (value) => calls.push(['setTrash', value]), (value) => calls.push(['setTrashed', value]), () => {}, () => {}, () => {}, () => ({ id: null }),
      async (...args) => calls.push(['deleteNoteRemote', ...args]),
      async () => { throw new Error('a blank note must not be saved'); },
      async () => snapshot, () => {}, (list) => list, 8000,
      { clearTimeout() {}, setTimeout() { return 0; } },
    );
    return { calls, refs, flush };
  };
  const deletes = (panel) => panel.calls.filter(([name]) => name === 'deleteNoteRemote');

  const draft = build(0);
  draft.refs.pendingRef.current = blank('draft');
  assert(await draft.flush() === true, 'a blanked draft flushes');
  assert(JSON.stringify(deletes(draft)) === JSON.stringify([['deleteNoteRemote', 'draft', true]]),
    'a note that never reached the Host is discarded for good');

  const trashed = { id: 'stored', text: 'what it said before', tags: [], attachments: [], deletedAt: 5, updatedAt: 4 };
  const stored = build(4, { notes: [], archived: [], trashed: [trashed], revision: 10 });
  stored.refs.pendingRef.current = blank('stored');
  assert(await stored.flush() === true, 'a blanked stored note flushes');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert(JSON.stringify(deletes(stored)) === JSON.stringify([['deleteNoteRemote', 'stored']]),
    'a blanked stored note is soft-deleted, not discarded');
  assert(stored.calls.some(([name, value]) => name === 'setTrash' && value.note === trashed), 'the undo banner offers the trashed note');

  const typed = build(4);
  typed.refs.pendingRef.current = { ...blank('typed'), text: 'still has text' };
  assert(await typed.flush() === false, 'a failed save reports back');
  assert(deletes(typed).length === 0, 'a note with text is never deleted by a flush');

  console.log('blank note test passed');
}
