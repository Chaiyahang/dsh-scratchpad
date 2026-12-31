import { createHarness, assert } from './helpers.mjs';
import { mountPanel } from './client-runtime.mjs';

// Snapshot restore from the panel: open the overflow menu, choose a snapshot,
// confirm, and see the store and the panel both return to that generation.
const harness = await createHarness();
const panel = await mountPanel(harness);
try {
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'restore-v1', text: 'original note', createdAt: 1, updatedAt: 10, attachments: [] } } });
  await harness.request('POST', '/api/scratchpad/import', { json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'restore-v2', text: 'imported later', createdAt: 2, updatedAt: 20 }] } } });
  await new Promise((resolve) => setTimeout(resolve, 120));
  // Reload the panel so it sees both notes before restoring.
  panel.unmount();
} finally {
  await harness.cleanup();
}
const h2 = await createHarness();
const p2 = await mountPanel(h2);
try {
  await h2.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'restore-v1', text: 'original note', createdAt: 1, updatedAt: 10, attachments: [] } } });
  await h2.request('POST', '/api/scratchpad/import', { json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'restore-v2', text: 'imported later', createdAt: 2, updatedAt: 20 }] } } });
  await new Promise((resolve) => setTimeout(resolve, 120));
  p2.unmount();
  const p3 = await mountPanel(h2);
  try {
    await p3.waitFor(() => !p3.text().includes('L:panel.loading'));
    const kebab = p3.find((node) => node.type === 'button' && node.props?.['aria-label'] === 'L:menu.more');
    assert(kebab, 'the overflow menu button exists');
    await p3.click(kebab);
    const restoreItem = p3.findButton('L:data.restoreSnapshot');
    assert(restoreItem, 'the menu offers Restore from snapshot');
    await p3.click(restoreItem);
    await p3.waitFor(() => p3.text().includes('L:data.restoreSnapshotTitle'));
    const restoreButton = p3.findButton('L:data.restoreSnapshotConfirm');
    assert(restoreButton, 'the dialog lists a Restore button');
    await p3.click(restoreButton);
    await p3.waitFor(() => p3.text().includes('L:data.restoreSnapshotRestored'));
    const live = await h2.request('GET', '/api/scratchpad/notes');
    assert(live.body.notes.some((note) => note.id === 'restore-v1') && !live.body.notes.some((note) => note.id === 'restore-v2'),
      'the restored snapshot replaces the imported generation');
    console.log('client snapshot restore UI test passed');
  } finally {
    p3.unmount();
  }
} finally {
  await h2.cleanup();
}
