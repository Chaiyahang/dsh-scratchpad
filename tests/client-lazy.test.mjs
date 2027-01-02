import { createHarness, assert } from './helpers.mjs';
import { mountPanel } from './client-runtime.mjs';

const cardsOf = (panel) => panel.nodes((node) => typeof node.type === 'function' && node.type.name === 'NoteCard');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Lazy summary loading: cards arrive as excerpts, opening a long note fetches
// its body, search/todo views load full bodies on demand, and pages grow on Show more.
const harness = await createHarness();
try {
  const longText = 'x'.repeat(2500) + '\n- [ ] task at the very end\nneedle at the end';
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'long', text: longText, createdAt: 1, updatedAt: 10, attachments: [] } } });
  await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'short', text: 'short note', createdAt: 2, updatedAt: 20, attachments: [] } } });
  const panel = await mountPanel(harness);
  try {
    await panel.waitFor(() => !panel.text().includes('L:panel.loading') && cardsOf(panel).length === 2);
    const longCard = cardsOf(panel).find((node) => node.props.note.id === 'long');
    assert(longCard, 'the long note appears as a summary card');
    assert(longCard.props.note.text.length === 2000 && longCard.props.note.excerptTruncated === true, 'the card carries only the bounded excerpt');
    longCard.props.onOpen(longCard.props.note);
    await panel.waitFor(() => panel.textarea() && panel.textarea().props.value.length === longText.length);
    assert(panel.textarea().props.value.includes('needle at the end'), 'opening a truncated note fetches its full body');

    // Search loads full matching notes from the Host so matches beyond the excerpt are found.
    const search = panel.find((node) => node.type === 'input' && node.props.type === 'search');
    search.props.onChange({ target: { value: 'needle' } });
    await panel.waitFor(() => cardsOf(panel).length === 1 && cardsOf(panel)[0].props.note.id === 'long');
    assert(cardsOf(panel)[0].props.note.text.includes('needle at the end'), 'search matches full note text beyond the excerpt');
    search.props.onChange({ target: { value: '' } });
    await panel.waitFor(() => cardsOf(panel).length === 2);

    // Todo view loads full live notes only when opened.
    const todoTab = panel.find((node) => node.type === 'button' && node.props?.role === 'tab' && node.props?.['data-view'] === 'todos');
    assert(todoTab, 'the to-do tab exists');
    await panel.click(todoTab);
    await panel.waitFor(() => panel.text().includes('task at the very end'));
    console.log('client lazy loading test passed');
  } finally {
    panel.unmount();
  }
} finally {
  await harness.cleanup();
}

// Pagination: the first 80 summaries load, Show more fetches the next page.
const many = await createHarness();
const page = await mountPanel(many);
try {
  for (let i = 0; i < 82; i += 1) {
    await many.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'p' + i, text: 'note ' + i, createdAt: 1, updatedAt: i + 1, attachments: [] } } });
  }
  // The panel mounted before the notes were saved; trigger a poll by focusing.
  page.windows.win.__noop = true;
  page.unmount();
  const page2 = await mountPanel(many);
  try {
    await page2.waitFor(() => cardsOf(page2).length === 80);
    const more = page2.findButton('L:panel.showMore');
    assert(more, 'the feed offers Show more when more summaries exist');
    await page2.click(more);
    await page2.waitFor(() => cardsOf(page2).length === 82);
    console.log('client summary pagination test passed');
  } finally {
    page2.unmount();
  }
} finally {
  await many.cleanup();
}
