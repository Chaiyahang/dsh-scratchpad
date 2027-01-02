import { readFileSync } from 'node:fs';
import { assert } from './helpers.mjs';

// Guards on the client half that need no browser: the download helper that
// replaced link navigation for exports, the two UI dictionaries, and a few
// decisions that are easiest to pin where they are written.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const slice = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error(`missing markers ${startMarker}`);
  return source.slice(start, end);
};

// --- downloadResponse ---
// A refused export must surface as a message. As a link it used to navigate
// the panel to the raw error body.
const clicks = [];
let released = null;
const anchor = { set href(value) {}, click() { clicks.push(this.download); }, remove() {} };
const fakeDocument = { createElement: (tag) => (tag === 'a' ? anchor : {}), body: { appendChild() {} } };
const fakeUrl = { createObjectURL: (blob) => `blob:${blob.size}`, revokeObjectURL: (url) => { released = url; } };
const fakeWindow = { setTimeout: (fn) => fn() };
const downloadResponse = new Function('document', 'URL', 'window',
  `${slice('    async function downloadResponse(response, fileName) {', '    /** Combined snapshot:')} return downloadResponse;`)(fakeDocument, fakeUrl, fakeWindow);

const refused = await downloadResponse(
  { ok: false, status: 413, json: async () => ({ ok: false, error: { message: 'export exceeds 100 MB of attachments' } }) },
  'x.json',
).catch((error) => error);
assert(refused instanceof Error && refused.message === 'export exceeds 100 MB of attachments' && refused.status === 413,
  'a refused export throws the server\'s message together with its status');
assert(clicks.length === 0, 'a refused export downloads nothing');

const bare = await downloadResponse({ ok: false, status: 500, json: async () => { throw new Error('not JSON'); } }, 'x.json').catch((error) => error);
assert(bare instanceof Error && bare.message === 'HTTP 500' && bare.status === 500, 'an error body that is not JSON still reports the status');

await downloadResponse({ ok: true, blob: async () => ({ size: 12 }) }, 'scratchpad-20261205-000000.json');
assert(clicks.length === 1 && clicks[0] === 'scratchpad-20261205-000000.json' && released === 'blob:12',
  'a finished export downloads under the given name and releases its object URL');

// --- Where the panel's decisions are written ---
assert(!source.includes("href: API + '/export?attachments=1'"), 'export all no longer navigates to the API');
assert(source.includes('body: JSON.stringify({ all: true })'), 'export all goes through the POST channel, like the selection export');
assert(source.indexOf('file.size > IMPORT_MAX_BYTES') < source.indexOf('document = JSON.parse(await file.text())'),
  'an oversized backup is refused before it is read');
assert(source.includes('notes: staged.document.notes.slice(0, MAX_IMPORT_NOTES)'), 'a truncated import sends only the notes that will land');
assert(!source.includes('function highlightTerms'), 'the dead highlightTerms helper is gone');
assert(source.split('.dsh-sp__noteTools{display:flex').length - 1 === 1, 'the card tools base rule is declared once');

// --- Dictionaries: every UI string exists in both languages ---
const dicts = new Function(`${slice('    const DICTS = {', '\n    };')}\n}; return DICTS;`)();
const en = Object.keys(dicts.en);
const zh = Object.keys(dicts.zh);
assert(en.length > 100 && zh.length > 100, `both dictionaries are present (${en.length} / ${zh.length} strings)`);
const missing = [...en.filter((key) => !(key in dicts.zh)), ...zh.filter((key) => !(key in dicts.en))];
assert(missing.length === 0, `no string exists in one language only (missing: ${missing.join(', ') || 'none'})`);
for (const key of ['data.importTooLarge', 'data.importTruncated', 'data.exportTooLarge', 'tags.privateHint',
  'data.importSkipped', 'trash.emptied', 'trash.deletedForever', 'data.clearBackups', 'data.clearBackupsTitle',
  'data.clearBackupsNote', 'data.clearBackupsConfirm', 'data.backupsCleared']) {
  assert(dicts.en[key] && dicts.zh[key], `${key} is translated in both languages`);
}

// --- The private marker comes off one note at a time, by the lock button ---
// Three paths used to take it off by accident: Backspace in an empty tag box
// removed the last tag (the marker has no chip there, so it was invisible),
// and the filter chip's × and ✎ applied to every private note at once.
const tagBox = slice("h('input', {\n            className: 'dsh-sp__tagInput',", "h('datalist', { id: 'dsh-scratchpad-tag-options' }");
assert(tagBox.includes('removeTag([...editor.tags].reverse().find((tag) => !isPrivateTag(tag)))'),
  'Backspace in the tag box steps over the private marker');
assert(!source.includes('removeTag(editor.tags[editor.tags.length - 1])'), 'Backspace no longer removes whichever tag is last');
const filterChips = slice("allTags.map(([tag, count]) => h('span', { key: tag, className: 'dsh-sp__filterTag'", 'feedChildren.push(h(\'input\', {\n          ref: importInputRef,');
assert(filterChips.includes('...(isPrivateTag(tag) ? [] : ['), 'a private filter chip carries neither the rename nor the delete tool');
assert(slice('const removeTagEverywhere = useCallback((tag) => {', 'const targets = [...notes, ...archived]').includes('if (isPrivateTag(tag)) return;'),
  'removing a tag everywhere leaves the private marker alone');
assert(slice('const renameTagEverywhere = useCallback((tag, nextName) => {', 'const targets = [...notes, ...archived]').includes('if (isPrivateTag(tag) ||'),
  'renaming a tag everywhere leaves it alone too');

// --- Images that arrive without a thumbnail get one from the panel ---
// Only the panel's own upload makes a thumbnail; an image the Agent attached
// or an import brought in had none, and the feed decoded the full image for
// every card. The panel makes the missing one and files it through the
// thumbnail route, once per image, one image at a time.
assert(source.includes('async function backfillThumb(noteId, attachment) {')
  && source.includes('await setThumbRemote(noteId, attachment.id, uploaded.storedName);'),
  'a missing thumbnail is made and filed for its image');
const backfill = slice('for (const note of [...notes, ...archived]) {', '}, [notes, archived]);');
assert(backfill.includes("attachment.kind !== 'image' || attachment.thumbName || thumbTriedRef.current.has(attachment.id)"),
  'an image is tried once per session, so one without a possible thumbnail is not downloaded again on every refresh');
assert(backfill.includes('thumbQueueRef.current') && backfill.includes('.then(() => backfillThumb(note.id, attachment))'),
  'thumbnails are made one image at a time');
assert(source.includes("body: JSON.stringify({ id: noteId, attachmentId, thumbName })"), 'the thumbnail is filed with the note and attachment it belongs to');
// Run against stand-ins for its four steps.
{
  const calls = [];
  const backfillThumb = new Function('fetchScratchpadBlob', 'makeThumb', 'uploadAttachment', 'setThumbRemote', 'File',
    `${slice('async function backfillThumb(noteId, attachment) {', 'function attachmentUrl(id, download, variant) {')} return backfillThumb;`)(
    async (attachment) => { calls.push(['fetch', attachment.id]); return { size: 12 }; },
    async (file) => { calls.push(['thumb', file.name, file.type]); return file.type === 'image/png' ? { name: 'shot.t.webp' } : null; },
    async (thumb) => { calls.push(['upload', thumb.name]); return { storedName: 'thumb-1' }; },
    async (...args) => { calls.push(['file', ...args]); },
    class { constructor(parts, name, options) { this.name = name; this.type = options.type; } },
  );
  await backfillThumb('note-1', { id: 'att-1', name: 'shot.png', type: 'image/png' });
  assert(JSON.stringify(calls) === JSON.stringify([['fetch', 'att-1'], ['thumb', 'shot.png', 'image/png'], ['upload', 'shot.t.webp'], ['file', 'note-1', 'att-1', 'thumb-1']]),
    'the image is fetched, its thumbnail made under the attachment\'s own type, uploaded and filed with both ids');
  calls.length = 0;
  await backfillThumb('note-1', { id: 'att-2', name: 'x.svg', type: 'image/svg+xml' });
  assert(calls.length === 2 && calls[1][0] === 'thumb', 'an image no thumbnail can be made of uploads nothing and files nothing');
}

// --- What the panel says after it destroyed something, or left something out ---
// Emptying the trash takes a snapshot first, and a "delete forever" leaves
// earlier snapshots in place: the panel now says so instead of implying the
// notes are gone. An import reports what the Host skipped.
const emptyTrash = slice('const emptyTrash = useCallback(() => {', 'const onDrop = useCallback((event) => {');
assert(emptyTrash.includes("setNotice(t('trash.emptied'))"), 'emptying the trash says that a snapshot holds the notes');
assert(slice('const deleteForever = useCallback((note) => {', 'const toggleArchive = useCallback((note) => {').includes("setNotice(t('trash.deletedForever'))"),
  'deleting a note forever says that earlier snapshots may hold it');
assert(source.includes("const leftOut = Number(result.skipped) || 0;") && source.includes("t('data.importSkipped')"),
  'an import reports how many notes the Host left out');
assert(source.includes("const missing = Number(result.missingAttachments) || 0;") && source.includes("t('data.importMissing')"),
  'an import reports how many attachment payloads were missing');
assert(source.includes("offline ? h('div', { className: 'dsh-sp__notice', role: 'status'") && source.includes("t('panel.offline')"),
  'the offline state is actually rendered, not only tracked');
assert(source.includes('restoreFocusRef') && source.includes("event.key !== 'Tab'") && source.includes('focusable'),
  'dialogs trap Tab and restore focus when they close');
assert(source.includes('dialogRef') && source.includes('focusDialog'),
  'the lightbox manages its own dialog focus');
assert(['trash.emptied', 'trash.deletedForever'].every((key) => dicts.en[key].includes('Clear all backups') && dicts.zh[key].includes('清除所有备份')),
  'after a delete the panel names the entry that erases what is left');

// --- "Clear all backups" is asked for, then confirmed ---
// Neither "delete forever" nor an emptied trash is erasing: snapshots taken
// before still hold the notes, and so does the rotated backup. The entry that
// is has to say how much it removes before it does anything, the Host only
// acts on a request that says so, and a failure keeps the question up.
const purgeEntry = slice("title: t('data.clearBackupsHint')", '\n');
assert(purgeEntry.includes('onClick: () => askClearBackups()') && purgeEntry.includes("t('data.clearBackups')"),
  'the menu entry opens the question');
assert(!purgeEntry.includes('clearSnapshotsRemote'), 'and removes nothing by itself');
const purgeDialog = slice("backupPurge ? h('div', {", "notice ? h('div', { className: 'dsh-sp__toast'");
assert(purgeDialog.includes("t('data.clearBackupsCount') + ' ' + backupPurge.count")
  && purgeDialog.includes("t(backupPurge.count > 0 ? 'data.clearBackupsNote' : 'data.clearBackupsNone')"),
  'the question says how many snapshots go, and that it cannot be undone — or that there is nothing to remove');
assert(purgeDialog.includes('disabled: purging || backupPurge.count === 0'), 'nothing can be confirmed when there is nothing to remove');
assert(purgeDialog.includes('onClick: () => { void confirmClearBackups(); }') && !purgeDialog.includes('clearSnapshotsRemote()'),
  'only the dialog\'s button starts the purge');
assert(source.includes('body: JSON.stringify({ confirm: true })'), 'and the request carries the confirmation');
assert(slice('// Esc dismisses the import and purge dialogs', '}, [backupPurge, importPreview, snapshotRestore, historyOpen, listView, query]);')
  .includes('else if (backupPurge) setBackupPurge(null);'), 'Esc closes the question without purging');
// Run against stand-ins for the two calls and the state setters.
{
  const calls = [];
  let notice = '';
  let reply = { ok: true, count: 3 };
  let failure = null;
  const useCallback = (fn) => fn;
  const t = (key) => key;
  const remote = (name, respond) => async () => { calls.push([name]); if (failure) throw failure; return respond(); };
  const askClearBackups = new Function('useCallback', 'setMenuOpen', 'snapshotCountRemote', 'setBackupPurge', 'setNotice',
    `${slice('const askClearBackups = useCallback(() => {', 'const confirmClearBackups = useCallback(async () => {')} return askClearBackups;`)(
    useCallback,
    (value) => calls.push(['menu', value]),
    remote('count', () => reply),
    (value) => calls.push(['dialog', value]),
    (value) => { notice = value; },
  );
  const confirmClearBackups = new Function('useCallback', 'setPurging', 'clearSnapshotsRemote', 'setBackupPurge', 'setNotice', 't',
    `${slice('const confirmClearBackups = useCallback(async () => {', '      /** Open the restore dialog with the available snapshots. */')} return confirmClearBackups;`)(
    useCallback,
    (value) => calls.push(['purging', value]),
    remote('purge', () => ({ ok: true, removed: 7 })),
    (value) => calls.push(['dialog', value]),
    (value) => { notice = value; },
    t,
  );
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  askClearBackups();
  await settle();
  assert(JSON.stringify(calls) === JSON.stringify([['menu', false], ['count'], ['dialog', { count: 3 }]]),
    'the entry closes the menu, asks the Host how many snapshots there are, and opens the question with that number');
  calls.length = 0;
  notice = '';
  await confirmClearBackups();
  assert(JSON.stringify(calls) === JSON.stringify([['purging', true], ['purge'], ['dialog', null], ['purging', false]])
    && notice === 'data.backupsCleared 7',
    'confirming sends one purge, closes the question and reports how many snapshots went');

  calls.length = 0;
  notice = '';
  failure = new Error('disk full');
  await confirmClearBackups();
  assert(calls.some(([name]) => name === 'purge') && !calls.some(([name]) => name === 'dialog')
    && calls.at(-1)[0] === 'purging' && calls.at(-1)[1] === false && notice === 'data.clearBackupsFailed: disk full',
    'a failed purge keeps the question up and says what went wrong');

  calls.length = 0;
  notice = '';
  askClearBackups();
  await settle();
  assert(JSON.stringify(calls) === JSON.stringify([['menu', false], ['count']]) && notice === 'disk full',
    'when even the count cannot be read, no question opens — only the message');

  failure = null;
  reply = { ok: true };
  calls.length = 0;
  askClearBackups();
  await settle();
  assert(calls.at(-1)[0] === 'dialog' && calls.at(-1)[1].count === 0, 'a count the Host did not send reads as nothing to remove');
}

console.log('client guards test passed');
