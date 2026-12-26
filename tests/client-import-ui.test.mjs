import { createHarness, assert } from './helpers.mjs';
import { mountPanel } from './client-runtime.mjs';

// Import modal wired to the Host: preview counts both modes, merge keeps a
// trashed note in the trash, and replace restores it from the backup.
const harness = await createHarness();
const NOTES = '/api/scratchpad/notes';
const DELETE = '/api/scratchpad/notes/delete';
const save = (note) => harness.request('POST', NOTES, { json: { note } });
await save({ id: 'a', text: 'A-old', createdAt: 1, updatedAt: 10, attachments: [] });
await save({ id: 'd', text: 'D-old', createdAt: 2, updatedAt: 20, attachments: [] });
await save({ id: 'b', text: 'B-old', createdAt: 3, updatedAt: 30, attachments: [] });
await harness.request('POST', DELETE, { json: { id: 'b' } });

const panel = await mountPanel(harness);
const snapshot = async () => (await harness.request('GET', NOTES, { query: { include: 'trash' } })).body;
const findDialog = () => panel.find((node) => node.props?.role === 'dialog');
const fileInputNode = () => panel.find((node) => node.type === 'input' && node.props.type === 'file' && node.props.accept === 'application/json,.json');
const stage = async (document) => {
  const file = { name: 'backup.json', size: 100, text: async () => JSON.stringify(document) };
  fileInputNode().props.onChange({ target: { files: [file], value: '' } });
  return panel.waitFor(() => findDialog());
};
const waitSnapshot = async (predicate) => {
  for (let i = 0; i < 150; i += 1) {
    await panel.settle(12);
    const value = await snapshot();
    if (predicate(value)) return value;
  }
  throw new Error('host snapshot did not reach the expected state');
};

try {
  await panel.waitFor(() => !panel.text().includes('L:panel.loading'));

  // --- merge mode ---
  let dialog = await stage({
    format: 'dsh-scratchpad', version: 1,
    notes: [
      { id: 'a', text: 'A-merge', createdAt: 1, updatedAt: 100, archivedAt: 0, attachments: [] },
      { id: 'b', text: 'B-from-merge', createdAt: 3, updatedAt: 110, archivedAt: 0, attachments: [] },
      { id: 'c', text: 'C-new', createdAt: 4, updatedAt: 120, archivedAt: 0, attachments: [] },
    ],
  });
  let dialogText = panel.nodeText(dialog);
  assert(dialogText.includes('L:data.importNew 1') && dialogText.includes('L:data.importReplace 1') && dialogText.includes('L:data.importTrashedKept 1'),
    'merge preview counts new, replaced and trashed-kept notes');
  assert(dialogText.includes('L:data.importTrashedHint'), 'merge preview explains that trashed notes stay in the trash');
  const mergeTab = panel.find((node) => node.type === 'button' && node.props.role === 'tab' && panel.nodeText(node).includes('L:data.importModeMerge'));
  assert(mergeTab && mergeTab.props['aria-selected'] === true, 'merge is the default import mode');

  await panel.click(panel.findButton('L:data.importConfirm'));
  await panel.waitFor(() => findDialog() === undefined);
  let afterMerge = await waitSnapshot((body) => body.notes.some((note) => note.id === 'c' && note.text === 'C-new'));
  assert(afterMerge.notes.some((note) => note.id === 'a' && note.text === 'A-merge'), 'merge replaces the same-id live note');
  assert(afterMerge.notes.some((note) => note.id === 'd' && note.text === 'D-old'), 'merge keeps live notes missing from the backup');
  const trashedAfterMerge = afterMerge.trashed.find((note) => note.id === 'b');
  assert(trashedAfterMerge && trashedAfterMerge.text === 'B-old' && trashedAfterMerge.deletedAt > 0,
    'merge does not resurrect the trashed same-id note');

  // --- replace mode ---
  dialog = await stage({
    format: 'dsh-scratchpad', version: 1,
    notes: [
      { id: 'a', text: 'A-replace', createdAt: 1, updatedAt: 200, archivedAt: 0, attachments: [] },
      { id: 'b', text: 'B-restored', createdAt: 3, updatedAt: 210, archivedAt: 1700000000000, attachments: [] },
      { id: 'c', text: 'C-replace', createdAt: 4, updatedAt: 220, archivedAt: 0, attachments: [] },
    ],
  });
  dialogText = panel.nodeText(dialog);
  assert(dialogText.includes('L:data.importFileCount 3'), 'the dialog shows the backup note count');
  assert(!dialogText.includes('L:data.importRemoved'), 'merge preview does not show the replace removal count');
  const replaceTab = panel.find((node) => node.type === 'button' && node.props.role === 'tab' && panel.nodeText(node).includes('L:data.importModeReplace'));
  assert(replaceTab && replaceTab.props['aria-selected'] === false, 'the replace tab starts unselected');
  await panel.click(replaceTab);
  dialog = findDialog();
  dialogText = panel.nodeText(dialog);
  assert(dialogText.includes('L:data.importReplaceModeHint'), 'replace mode explains that the store becomes the backup');
  assert(dialogText.includes('L:data.importModeReplace 3') && dialogText.includes('L:data.importRemoved 1'),
    'replace preview shows imported total and notes that will be deleted');
  const selectedReplace = panel.find((node) => node.type === 'button' && node.props.role === 'tab' && panel.nodeText(node).includes('L:data.importModeReplace'));
  assert(selectedReplace.props['aria-selected'] === true, 'clicking the replace tab selects it');

  await panel.click(panel.findButton('L:data.importConfirm'));
  await panel.waitFor(() => findDialog() === undefined);
  const afterReplace = await waitSnapshot((body) => body.notes.some((note) => note.id === 'a' && note.text === 'A-replace'));
  assert(afterReplace.notes.length === 2 && afterReplace.notes.some((note) => note.id === 'c' && note.text === 'C-replace'),
    'replace leaves exactly the live notes from the backup');
  assert(!afterReplace.notes.some((note) => note.id === 'd') && afterReplace.trashed.length === 0,
    'replace deletes live notes missing from the backup and empties the trash');
  const restored = afterReplace.archived.find((note) => note.id === 'b');
  assert(restored && restored.text === 'B-restored' && restored.archivedAt === 1700000000000,
    'replace restores the trashed same-id note with the backup archived state');

  console.log('client import ui test passed');
} finally {
  panel.unmount();
  await harness.cleanup();
}
