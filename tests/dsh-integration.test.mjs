import { readFileSync } from 'node:fs';
import { createHarness, assert } from './helpers.mjs';

// The sidebar badge reads a tiny summary rather than the full note store.
const harness = await createHarness();
try {
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'todo-a', text: '- [ ] open one\n- [x] done\n- [ ] open two', createdAt: 1, updatedAt: 10, attachments: [] } } });
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'todo-b', text: '- [ ] open three', createdAt: 2, updatedAt: 20, attachments: [] } } });
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'todo-arch', text: '- [ ] archived open', createdAt: 3, updatedAt: 30, archivedAt: 40, attachments: [] } } });
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'todo-trash', text: '- [ ] trashed open', createdAt: 4, updatedAt: 50, attachments: [] } } });
  await harness.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'todo-trash' } });
  const summary = await harness.request('GET', '/api/scratchpad/summary');
  assert(summary.status === 200 && summary.body.ok === true, 'the summary route answers');
  assert(summary.body.openTasks === 3, `the summary counts open tasks in live notes only (got ${summary.body.openTasks})`);
  assert(Number.isInteger(summary.body.revision) && summary.body.revision > 0, 'the summary carries the store revision');
  console.log('summary route test passed');
} finally {
  await harness.cleanup();
}

// DSH 0.4.1 integration slots: a chat-selection action and a non-interactive
// sidebar trailing badge. The registrations must target the live slot names.
const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
assert(client.includes("ctx.slots.inject('conversation.chat.selection-actions'"), 'the panel registers a chat selection action');
assert(client.includes("id: 'scratchpad-save-selection'"), 'the selection action has its own id');
assert(client.includes("ctx.slots.inject('sidebar.panellist.trailing'"), 'the panel registers a sidebar trailing badge');
assert(client.includes("name: 'sidebar.panellist.trailing',\n          id: PANEL_ID"), 'the trailing badge targets the scratchpad panel row');
assert(client.includes("ctx.inject(['sidebarRightTabs', 'sidebarRight']") && client.includes("name: 'sidebar.right.pane.tab'"),
  'the panel registers a docked right-sidebar tab');
assert(client.includes('id: RIGHT_TAB_ID') && client.includes("kind: 'scratchpad'"), 'the right-sidebar tab type has a stable id and kind');
assert(client.includes("ctx.inject(['commandUi']") && client.includes("name: 'note'") && client.includes("kind: 'action'"),
  'the /note command opens the scratchpad panel');
assert(client.includes("ctx.inject(['inputTriggers']") && client.includes("trigger: '@'") && client.includes('createScratchpadInputSource'),
  'an @note composer source inserts a selected note');
assert(client.includes("ctx.slots.inject('tool.call.toolview'") && client.includes('ScratchpadToolView') && client.includes('SCRATCHPAD_TOOL_NAMES'),
  'scratchpad tool calls register custom conversation cards');
console.log('dsh integration test passed');
