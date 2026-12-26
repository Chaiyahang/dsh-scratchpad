import { createHarness, assert } from './helpers.mjs';
import { mountPanel } from './client-runtime.mjs';

// End-to-end smoke of the panel UI wired to the real Host harness:
// new note → ordered list continuation → preview → send to conversation.
const harness = await createHarness();
const panel = await mountPanel(harness);
try {
  await panel.waitFor(() => !panel.text().includes('L:panel.loading'));

  const newButton = panel.findButton('L:panel.new');
  assert(newButton, 'the panel renders a New note button');
  await panel.click(newButton);
  await panel.waitFor(() => panel.textarea() !== undefined);
  assert(panel.textarea().props.value === '', 'New note opens an empty composer');

  await panel.change('1. 第一项');
  assert(panel.textarea().props.value === '1. 第一项', 'typing updates the editor value');

  const caretEnd = '1. 第一项'.length;
  panel.setCaret(caretEnd, caretEnd);
  const prevented = await panel.keydown({ key: 'Enter' });
  assert(prevented === true, 'Enter on a list item is handled by the editor');
  assert(panel.textarea().props.value === '1. 第一项\n2. ', 'Enter continues the ordered list with the next number');
  assert(panel.caret().start === panel.textarea().props.value.length, 'the caret moves to the end of the new prefix');

  await panel.change(panel.textarea().props.value + '第二项');
  await panel.keydown({ key: 's', metaKey: true });

  let saved = null;
  for (let i = 0; i < 100 && saved === null; i += 1) {
    await panel.settle(15);
    const listed = await harness.request('GET', '/api/scratchpad/notes');
    saved = listed.body.notes.find((note) => note.text.includes('第一项')) ?? null;
  }
  assert(saved, 'Cmd+S saves the note to the Host');
  assert(saved.text === '1. 第一项\n2. 第二项', 'the saved note keeps both list lines');

  const previewButton = panel.find((node) => node.type === 'button' && node.props['aria-label'] === 'L:editor.preview');
  assert(previewButton, 'the toolbar renders the preview toggle');
  await panel.click(previewButton);
  await panel.waitFor(() => panel.find((node) => node.props?.role === 'region' && node.props['aria-label'] === 'L:editor.preview') !== undefined);
  const previewRegion = panel.find((node) => node.props?.role === 'region' && node.props['aria-label'] === 'L:editor.preview');
  assert(panel.nodeText(previewRegion).includes('第一项') && panel.nodeText(previewRegion).includes('第二项'), 'preview renders the note text');

  const sendButton = panel.find((node) => node.type === 'button' && node.props['aria-label'] === 'L:editor.send');
  assert(sendButton, 'the toolbar renders the Send to chat button');
  await panel.click(sendButton);
  assert(panel.sentCount() === 1, 'Send to chat calls sendToConversation');
  const handoff = panel.takeComposerText();
  assert(handoff && handoff.text === '1. 第一项\n2. 第二项' && handoff.attachments.length === 0, 'the note text is handed to the conversation composer');

  console.log('client interaction test passed');
} finally {
  panel.unmount();
  await harness.cleanup();
}
