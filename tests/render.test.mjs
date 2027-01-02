import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

// Extract the whole module factory body (constants + helpers + components) so a
// render-time crash — the "blank panel" class of regressions — fails here.
const start = source.indexOf("    const NS = 'scratchpad';");
const end = source.indexOf('    return {\n      inject:', start);
if (start < 0 || end < 0) throw new Error('client.js factory markers not found');
const body = source.slice(start, end);

// PanelPage's useState declaration order, derived from the source itself so
// the state-driven scenarios below survive reorders of the declarations.
// Only the PanelPage region is scanned — earlier components (AttachmentTile)
// have their own useStates that must not shift the mapping.
const panelSource = body.slice(body.indexOf('function PanelPage('));
const stateNames = [...panelSource.matchAll(/const \[(\w+), set\w+\] = useState\(/g)].map((match) => match[1]);

const createElement = (type, props, ...children) => ({ type, props: props ?? {}, children });

let overrides = new Map();
let cursor = 0;
const useState = (initial) => {
  const index = cursor++;
  const name = stateNames[index];
  if (name && overrides.has(name)) return [overrides.get(name), () => {}];
  return [typeof initial === 'function' ? initial() : initial, () => {}];
};
const useRef = (value) => ({ current: value });
const useCallback = (fn) => fn;
const useMemo = (compute) => compute();
const useEffect = () => {};
const useLayoutEffect = () => {};
const React = { Fragment: 'fragment' };

const build = new Function('h', 'React', 'useState', 'useEffect', 'useLayoutEffect', 'useMemo', 'useRef', 'useCallback',
  body + '\nreturn { PanelPage, NoteCard, ArchiveCard, TrashCard, AttachmentTile, Lightbox, SelectionSaveAction, SidebarTodoBadge, ScratchpadToolView };');
const parts = build(createElement, React, useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback);

function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
  console.log(`ok: ${message}`);
}

const t = (key) => 'L:' + key;
const noop = () => {};
const now = Date.now();
const note = {
  id: 'n1',
  text: '看 https://example.com/a 和 **加粗**\n- [ ] 任务',
  tags: ['工作'],
  pinned: true,
  createdAt: now,
  updatedAt: now,
  deletedAt: 0,
  attachments: [{ id: 'a1', name: 'shot.png', type: 'image/png', size: 12, kind: 'image', storedName: 'a1.png' }],
};
const editor = { id: 'n1', text: '', tags: [], pinned: false, createdAt: 0, updatedAt: 0, attachments: [] };

/** Render PanelPage with named useState values overridden. */
function renderWith(states) {
  overrides = new Map(Object.entries(states));
  cursor = 0;
  return parts.PanelPage({ t, sendToConversation: noop, shortcutHint: () => '⌘⇧S', newHint: () => '', searchHint: () => '' });
}

/** Walk the element tree collecting text, class names and component names. */
function collect(node, into = { text: [], cls: [], types: [] }) {
  if (node === null || node === undefined || typeof node === 'boolean') return into;
  if (typeof node === 'string' || typeof node === 'number') {
    into.text.push(String(node));
    return into;
  }
  if (Array.isArray(node)) {
    for (const child of node) collect(child, into);
    return into;
  }
  if (typeof node.type === 'function') {
    into.types.push(node.type.name);
    // Invoke child components (the panel tree has no recursion) so assertions
    // can reach class names rendered INSIDE them (Lightbox etc.).
    try {
      return collect(node.type(node.props ?? {}), into);
    } catch {}
  }
  const props = node.props;
  if (props) {
    if (props.className) into.cls.push(...String(props.className).split(/\s+/));
    collect(props.children, into);
  }
  collect(node.children, into);
  return into;
}

// Baseline: the default state still renders (loading feed, composer, toolbar).
const page = collect(renderWith({}));
assert(page.text.includes('L:panel.loading'), 'PanelPage renders the default state without throwing');

// Search without hits: the empty state must surface AND offer the escape hatch.
const noHits = collect(renderWith({ ready: true, notes: [note], query: 'zzz' }));
assert(noHits.text.includes('L:panel.noResults'), 'no-hit search shows the no-results message');
assert(noHits.text.includes('L:panel.clearSearch'), 'no-hit search offers the clear-search button');

// Empty trash shows its own icon, not the generic one.
const emptyTrash = collect(renderWith({ ready: true, listView: 'trash' }));
assert(emptyTrash.text.includes('L:trash.empty'), 'empty trash shows the trash message');
assert(emptyTrash.types.includes('TrashIcon'), 'empty trash uses the trash icon');

// The import confirmation modal: file name, counts and actions all present.
const importModal = collect(renderWith({
  ready: true,
  importPreview: { document: {}, name: 'backup.json', newCount: 2, replaceCount: 1 },
}));
assert(importModal.cls.includes('dsh-sp__modal'), 'the import confirmation renders as a modal');
assert(importModal.text.includes('backup.json'), 'the import modal names the staged file');
assert(importModal.text.includes('L:data.importConfirm') && importModal.text.includes('L:data.importCancel'),
  'the import modal carries confirm and cancel actions');
assert(importModal.text.includes('L:data.importReplaceHint'), 'a replacing import carries the overwrite warning');

// "Clear all backups": a menu entry that opens a question, and the question
// itself — the count, what cannot be undone, and nothing to click when there
// is nothing to remove or a purge is already running.
const find = (node, match, found = []) => {
  if (node === null || node === undefined || typeof node !== 'object') return found;
  if (Array.isArray(node)) {
    for (const child of node) find(child, match, found);
    return found;
  }
  if (match(node)) found.push(node);
  find(node.props?.children, match, found);
  find(node.children, match, found);
  return found;
};
const carries = (node, text) => Array.isArray(node.children) && node.children.includes(text);
const purgeEntry = find(renderWith({ ready: true, menuOpen: true }), (node) => node.type === 'button' && carries(node, 'L:data.clearBackups'))[0];
assert(purgeEntry && purgeEntry.props.role === 'menuitem' && typeof purgeEntry.props.onClick === 'function',
  'the overflow menu carries "Clear all backups" as a menu item');

const question = (states) => find(renderWith({ ready: true, ...states }), (node) => node.props?.role === 'dialog')[0];
const actions = (dialog) => find(dialog, (node) => node.type === 'button');
const asked = question({ backupPurge: { count: 4 } });
const askedText = collect(asked).text.join('\n');
assert(askedText.includes('L:data.clearBackupsTitle') && askedText.includes('L:data.clearBackupsCount 4')
  && askedText.includes('L:data.clearBackupsNote'),
  'the purge question states how many snapshots go and that it cannot be undone');
const purgeCancel = actions(asked).find((node) => carries(node, 'L:data.clearBackupsCancel'));
assert(purgeCancel && purgeCancel.props.autoFocus === true,
  'keyboard focus lands in the question, on the button that does nothing');
const purgeConfirm = actions(asked).find((node) => carries(node, 'L:data.clearBackupsConfirm'));
assert(actions(asked).some((node) => carries(node, 'L:data.clearBackupsCancel'))
  && purgeConfirm && purgeConfirm.props.disabled === false && typeof purgeConfirm.props.onClick === 'function',
  'the question offers cancel, and a confirm that runs the purge');
const nothing = question({ backupPurge: { count: 0 } });
assert(collect(nothing).text.includes('L:data.clearBackupsNone')
  && actions(nothing).find((node) => carries(node, 'L:data.clearBackupsConfirm')).props.disabled === true,
  'with no snapshot to remove the question says so and cannot be confirmed');
const running = actions(question({ backupPurge: { count: 4 }, purging: true }));
assert(running.length === 2 && running.every((node) => node.props.disabled === true),
  'while the purge runs, neither button can be pressed');

// Bulk-selection mode: the bulk bar with its actions must exist.
const bulk = collect(renderWith({ ready: true, notes: [note], selectMode: true, selectedIds: new Set(['n1']) }));
assert(bulk.cls.includes('dsh-sp__bulkBar'), 'select mode renders the bulk bar');
assert(bulk.text.some((item) => item.includes('L:panel.selectedCount')) && bulk.text.some((item) => item.includes('L:panel.addTag')),
  'the bulk bar carries count and add-tag');
assert(bulk.text.includes('L:panel.selectAll') || bulk.text.includes('L:panel.selectNone'),
  'the bulk bar toggles between select-all and select-none');

// Notifications are toasts now — a set notice must have a render site.
const toast = collect(renderWith({ ready: true, notice: 'boom' }));
assert(toast.cls.includes('dsh-sp__toast') && toast.text.includes('boom'), 'a set notice renders as a toast');

// The status row keeps its left half on an empty editor (the character count is
// always there); the history button only appears once the note has versions, so
// a new note carries no dead control.
const nodesOf = (node, out = []) => {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) nodesOf(child, out);
    return out;
  }
  if (typeof node.type === 'function') return nodesOf(node.type(node.props ?? {}), out);
  out.push(node);
  if (node.props?.children) nodesOf(node.props.children, out);
  nodesOf(node.children, out);
  return out;
};
const historyButton = (states) => nodesOf(renderWith(states))
  .find((node) => node.type === 'button' && node.props?.['aria-label'] === 'L:history.open');
const emptyNote = collect(renderWith({ ready: true, notes: [note], editor }));
assert(emptyNote.text.includes('L:editor.chars 0'), 'an empty editor still shows its character count');
assert(historyButton({ ready: true, notes: [note], editor }) === undefined,
  'the history button stays away while the note has no versions');
const withHistoryButton = historyButton({ ready: true, notes: [{ ...note, historyCount: 2 }], editor: { ...editor, historyCount: 2 } });
assert(withHistoryButton !== undefined && !withHistoryButton.props.disabled,
  'the history button appears, enabled, once versions exist');

// The version-history body replaces the editor when opened.
const history = collect(renderWith({ ready: true, historyOpen: true, historyItems: [{ text: 'old text', updatedAt: now }], editor: { ...editor, historyCount: 2 } }));
assert(history.text.includes('L:history.restore'), 'an open history view offers restore');
assert(history.text.includes('old text'), 'history entries render their excerpt');

// A previewed attachment opens the lightbox with its action bar.
const lightbox = collect(renderWith({ ready: true, preview: note.attachments[0], previewList: note.attachments }));
assert(lightbox.cls.includes('dsh-sp__lightbox') && lightbox.cls.includes('dsh-sp__lightboxBar'),
  'a previewed attachment renders the lightbox with its action bar');

// A pasted log can run to a million characters; a card still carries only its
// head, so neither rendering the feed nor typing in the editor (which
// re-renders it on every keystroke) scales with the note.
const huge = { ...note, text: '日志标题\n' + '2026-12-05 INFO worker heartbeat ok\n'.repeat(30_000) };
const size = (node) => collect(node).text.reduce((total, part) => total + part.length, 0);
assert(huge.text.length > 1_000_000, 'the sample note runs past a million characters');
assert(size(parts.NoteCard({ note: huge, active: false, confirming: false, t, onOpen: noop, onTogglePin: noop, onRequestDelete: noop, onSend: noop })) < 2200,
  'a huge note renders only its head on a card');
assert(size(parts.TrashCard({ note: { ...huge, deletedAt: now }, t, onRestore: noop, onDeleteForever: noop })) < 2200,
  'a huge note renders only its head on a trash card');
const historyStates = { ready: true, historyOpen: true, historyItems: [{ text: huge.text, updatedAt: now }], editor: { ...editor, id: 'n1', historyCount: 1 } };
assert(size(renderWith(historyStates)) < 2400, 'a collapsed history row renders only its head');
assert(size(renderWith({ ...historyStates, expandedHistory: `${now}-0` })) > 1_000_000, 'an expanded history row still shows the whole text');

// A private tag is the user's promise to themselves that the Agent will not
// see the note, so the panel says so wherever the tag appears: a lock leads
// the label and a tooltip explains it.
{
  const tagged = { ...note, tags: ['私密', 'Ｐｒｉｖａｔｅ', '工作'] };
  /** The element tree with child components expanded in place, so a lock's position is visible. */
  const expand = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(expand);
    if (typeof node.type === 'function') return expand(node.type(node.props ?? {}));
    return { ...node, children: (node.children ?? []).map(expand) };
  };
  const walk = (node, out = []) => {
    if (node === null || node === undefined || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const child of node) walk(child, out);
      return out;
    }
    out.push(node);
    return walk(node.children, out);
  };
  const classes = (node) => String(node?.props?.className ?? '').split(' ');
  const leadsWithLock = (node) => node.children[0]?.type === 'svg' && node.children[0]?.props?.['aria-hidden'] === true;
  for (const [label, render] of [
    ['a note card', () => parts.NoteCard({ note: tagged, active: false, confirming: false, t, onOpen: noop, onTogglePin: noop, onRequestDelete: noop, onSend: noop })],
    ['an archive card', () => parts.ArchiveCard({ note: { ...tagged, archivedAt: now }, terms: '', t, onRestore: noop, onDelete: noop })],
  ]) {
    const labels = walk(expand(render())).filter((node) => classes(node).includes('dsh-sp__noteTag'));
    const locked = labels.filter((node) => classes(node).includes('dsh-sp__privateTag'));
    assert(labels.length === 3 && locked.length === 2, `${label} marks exactly its private tags`);
    assert(locked.every((node) => leadsWithLock(node) && node.props.title === 'L:tags.privateHint'), `${label} leads a private tag with a lock and explains it`);
    const plain = labels.filter((node) => !classes(node).includes('dsh-sp__privateTag'));
    assert(plain.length === 1 && plain[0].props.title === undefined && plain[0].children.every((child) => typeof child === 'string'), `${label} leaves an ordinary tag alone`);
  }
  const chip = walk(expand(renderWith({ ready: true, notes: [tagged] })))
    .find((node) => classes(node).includes('dsh-sp__filter') && node.children.some((child) => typeof child === 'string' && child.startsWith('私密')));
  assert(chip !== undefined && classes(chip).includes('dsh-sp__privateTag') && leadsWithLock(chip) && chip.props.title === 'L:tags.privateHint',
    'the filter chip of a private tag carries the same lock');
}

// The editor's 私密 switch is the discoverable way to set the private tag:
// pressed state reflects the tag, and the tag itself is not shown twice.
{
  const findToggle = (node, out = []) => {
    if (node === null || node === undefined || typeof node !== 'object') return out;
    if (Array.isArray(node)) {
      for (const child of node) findToggle(child, out);
      return out;
    }
    if (typeof node.type === 'function') return findToggle(node.type(node.props ?? {}), out);
    if (String(node.props?.className ?? '').split(' ').includes('dsh-sp__privateToggle')) out.push(node);
    findToggle(node.children, out);
    return out;
  };
  const privateEditor = { ...editor, id: 'n1', tags: ['工作', '私密'] };
  const on = findToggle(renderWith({ ready: true, notes: [note], editor: privateEditor }));
  assert(on.length === 1 && on[0].props['aria-pressed'] === 'true', 'a private note shows the switch pressed');
  assert(on[0].props.title === 'L:note.privateOff', 'a pressed switch offers to make the note public');
  const icon = on[0].children[0];
  // LockIcon wraps LineIcon, which is the one that returns the <svg>.
  const iconLeaf = (() => {
    let node = icon;
    while (node && typeof node.type === 'function') node = node.type(node.props ?? {});
    return node;
  })();
  assert(iconLeaf?.type === 'svg', 'the switch carries the lock icon');
  const chips = collect(renderWith({ ready: true, notes: [note], editor: privateEditor }))
    .cls.filter((name) => name === 'dsh-sp__tag');
  assert(chips.length === 1, 'the private tag is represented by the switch, not by a second chip');

  const off = findToggle(renderWith({ ready: true, notes: [note], editor: { ...editor, id: 'n1', tags: ['工作'] } }));
  assert(off.length === 1 && off[0].props['aria-pressed'] === 'false', 'an ordinary note shows the switch unpressed');
  assert(off[0].props.title === 'L:note.privateOn', 'an unpressed switch explains what marking private does');
}

// Component-level regression guards (kept from the original smoke test).
const card = parts.NoteCard({ note, active: true, confirming: false, t, onOpen: noop, onTogglePin: noop, onRequestDelete: noop, onSend: noop });
assert(card && typeof card.type !== 'undefined', 'NoteCard renders (links, thumbnails, tags)');

const trashCard = parts.TrashCard({ note: { ...note, deletedAt: now - 86400000, attachments: [] }, t, onRestore: noop, onDeleteForever: noop });
assert(trashCard && typeof trashCard.type !== 'undefined', 'TrashCard renders');

const tile = parts.AttachmentTile({ attachment: note.attachments[0], onRemove: noop, onOpen: noop, t });
assert(tile && typeof tile.type !== 'undefined', 'AttachmentTile renders');

const lightboxAlone = parts.Lightbox({ attachment: note.attachments[0], attachments: note.attachments, onClose: noop, t });
assert(lightboxAlone && typeof lightboxAlone.type !== 'undefined', 'Lightbox renders');

// Keyboard activation on an attachment thumbnail must not bubble into the
// card's note-opening role=button handler.
{
  const cardTree = parts.NoteCard({ note, active: true, confirming: false, t, selectMode: false, selected: false, onOpen: noop, onOpenAttachment: noop, onCopyText: noop, onExportMd: noop, onExport: noop, onArchive: noop, onTogglePin: noop, onRequestDelete: noop, onSend: noop });
  const buttons = [];
  const walk = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const child of node) walk(child); return; }
    if (typeof node.type === 'function') { walk(node.type(node.props)); return; }
    if (node.type === 'button' && String(node.props?.className || '').includes('dsh-sp__thumb')) buttons.push(node);
    if (node.props?.children !== undefined && node.children.length === 0) walk(node.props.children);
    for (const child of node.children || []) walk(child);
  };
  walk(cardTree);
  assert(buttons.length > 0, 'the card renders a clickable attachment thumbnail');
  let stopped = false;
  buttons[0].props.onKeyDown?.({ key: 'Enter', stopPropagation() { stopped = true; }, preventDefault() {} });
  assert(stopped, 'Enter on a thumbnail stops propagation to the card opener');
}

// Gallery arrows need their own accessible names; the previous button used to
// borrow the close label and the next button had none.
{
  const second = { ...note.attachments[0], id: 'att-second', name: 'second.png' };
  const gallery = parts.Lightbox({ attachment: note.attachments[0], attachments: [note.attachments[0], second], onClose: noop, onNavigate: noop, t });
  const buttons = [];
  const walk = (node) => {
    if (node === null || node === undefined || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const child of node) walk(child); return; }
    if (node.type === 'button') buttons.push(node);
    if (node.props?.children !== undefined && node.children.length === 0) walk(node.props.children);
    for (const child of node.children || []) walk(child);
  };
  walk(gallery);
  assert(buttons.some((button) => button.props['aria-label'] === 'L:lightbox.previous'), 'the previous gallery arrow has its own aria-label');
  assert(buttons.some((button) => button.props['aria-label'] === 'L:lightbox.next'), 'the next gallery arrow has its own aria-label');
  assert(!buttons.some((button) => button.props.title === '←' && button.props['aria-label'] === 'L:lightbox.close'), 'the previous arrow no longer borrows the close label');
}

console.log('render smoke test passed');

// Custom tool card: shows the tool action, result summary and opens Scratchpad.
{
  let opened = null;
  const card = parts.ScratchpadToolView({
    toolName: 'scratchpad_read',
    phase: 'result',
    block: { content: [{ type: 'text', text: 'Note abc123\ncreated ...' }], isError: false, meta: { noteId: 'abc123' } },
    openScratchpad: (noteId) => { opened = noteId; },
    t,
  });
  const texts = [];
  let button = null;
  const walk = (node) => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string' || typeof node === 'number') { texts.push(String(node)); return; }
    if (typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const child of node) walk(child); return; }
    if (node.type === 'button') button = node;
    if (node.props?.children !== undefined && node.children.length === 0) walk(node.props.children);
    for (const child of node.children || []) walk(child);
  };
  walk(card);
  assert(texts.includes('L:tool.read') && texts.includes('L:tool.done') && texts.some((text) => text.includes('Note abc123')), 'the tool card shows its action, status and result summary');
  assert(button && button.children[0] === 'L:tool.open', 'the tool card renders an Open Scratchpad button');
  button.props.onClick();
  assert(opened === 'abc123', 'the tool card passes the note id to the opener');
}

// Chat selection action: POSTs the selected text as a new note, clears the
// selection, and keeps the button in a saved state until the pill dismisses.
{
  const calls = [];
  const savedWindow = globalThis.window;
  const savedFetch = globalThis.fetch;
  globalThis.window = { crypto: { randomUUID: () => 'selection-note-id' }, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {}, addEventListener() {}, removeEventListener() {} };
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    return new Response(JSON.stringify({ ok: true, note: { id: 'selection-note-id', text: 'selected text' } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    let cleared = false;
    const action = parts.SelectionSaveAction({
      readText: () => '  selected text  ',
      clearSelection: () => { cleared = true; },
      dismiss: () => {},
      t,
    });
    assert(action.type === 'button' && action.children[0] === 'L:selection.save', 'the selection action renders its Save to Scratchpad label');
    await action.props.onClick();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert(calls.length === 1 && calls[0].path === '/api/scratchpad/notes' && calls[0].init.method === 'POST', 'the selection action POSTs to the notes route');
    const body = JSON.parse(calls[0].init.body);
    assert(body.note.id === 'selection-note-id' && body.note.text === 'selected text', 'the selected text is trimmed and stored as a new note');
    assert(cleared === true, 'the browser selection is cleared after saving');
  } finally {
    globalThis.window = savedWindow;
    globalThis.fetch = savedFetch;
  }
}
