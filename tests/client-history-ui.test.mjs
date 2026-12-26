import { createHarness, assert } from './helpers.mjs';
import { mountPanel } from './client-runtime.mjs';

// The history view's Restore button goes through the panel UI and must send a
// checkpoint save so the overwritten version stays in history.
const harness = await createHarness();
const NOTES = '/api/scratchpad/notes';
const HISTORY = '/api/scratchpad/notes/history';
const MIN = 60 * 1000;
const T0 = 1_800_000_000_000;
const note = (text, updatedAt) => ({ id: 'hist-note', text, createdAt: 1, updatedAt, attachments: [], tags: [], pinned: false });
await harness.request('POST', NOTES, { json: { note: note('v1', T0) } });
await harness.request('POST', NOTES, { json: { note: note('v2', T0 + MIN) } });

const panel = await mountPanel(harness);
try {
  await panel.waitFor(() => !panel.text().includes('L:panel.loading'));
  const card = panel.find((node) => node.props?.note?.id === 'hist-note' && typeof node.props.onOpen === 'function');
  assert(card, 'the panel renders the note card');
  card.props.onOpen(card.props.note);
  await panel.waitFor(() => panel.textarea() !== undefined && panel.textarea().props.value === 'v2');

  const historyButton = panel.find((node) => node.type === 'button' && node.props['aria-label'] === 'L:history.open');
  assert(historyButton, 'opening the note shows the history button');
  await panel.click(historyButton);

  const restoreButton = await panel.waitFor(() => panel.find((node) => node.type === 'button' && panel.nodeText(node).includes('L:history.restore')));
  assert(restoreButton, 'the history view lists a Restore button');
  await panel.click(restoreButton);

  let items = [];
  for (let i = 0; i < 100 && items.length < 2; i += 1) {
    await panel.settle(15);
    items = (await harness.request('GET', HISTORY, { query: { id: 'hist-note' } })).body.history;
  }
  assert(items.length === 2 && items[0].text === 'v2' && items[1].text === 'v1', 'restoring a history version records the overwritten version');
  const detail = await harness.request('GET', NOTES);
  const restored = detail.body.notes.find((item) => item.id === 'hist-note');
  assert(restored && restored.text === 'v1', 'the old version is restored on the Host');
  await panel.waitFor(() => panel.textarea() !== undefined && panel.textarea().props.value === 'v1');

  console.log('client history restore ui test passed');
} finally {
  panel.unmount();
  await harness.cleanup();
}
