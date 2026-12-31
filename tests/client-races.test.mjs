import { createHarness, assert } from './helpers.mjs';
import { mountPanel } from './client-runtime.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cardsOf = (panel) => panel.nodes((node) => typeof node.type === 'function' && node.type.name === 'NoteCard');

// Opening another note must not discard edits when the save fails: the panel
// used to ignore flush(false) and switch anyway, clearing the pending draft.
{
  const harness = await createHarness();
  try {
    await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'race-a', text: 'alpha-note', createdAt: 1, updatedAt: 100, attachments: [] } } });
    await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'race-b', text: 'beta-note', createdAt: 2, updatedAt: 200, attachments: [] } } });
    const panel = await mountPanel(harness);
    try {
      await panel.waitFor(() => !panel.text().includes('L:panel.loading') && cardsOf(panel).length === 2);
      const card = (text) => cardsOf(panel).find((node) => node.props.note.text.includes(text));
      card('beta-note').props.onOpen(card('beta-note').props.note);
      await panel.waitFor(() => panel.textarea()?.props.value === 'beta-note');
      await panel.change('beta-note edited');
      const route = harness.routes.get('/api/scratchpad/notes');
      const original = route.fetch;
      let failPost = true;
      route.fetch = async (request) => {
        if (failPost && request.method === 'POST') {
          failPost = false;
          return new Response(JSON.stringify({ ok: false, error: { message: 'disk full' } }), { status: 500, headers: { 'content-type': 'application/json' } });
        }
        return original(request);
      };
      card('alpha-note').props.onOpen(card('alpha-note').props.note);
      await panel.settle(30);
      assert(panel.textarea()?.props.value === 'beta-note edited', 'a failed save keeps the current note open with its edited text');
      assert(panel.text().includes('L:editor.saveFailed'), 'the failed save is surfaced in the editor');
    } finally {
      panel.unmount();
    }
  } finally {
    await harness.cleanup();
  }
  console.log('client race (open note after failed save) passed');
}

// Typing while an attachment upload is in flight must survive the upload's
// completion: the old code captured the editor before awaiting and wrote that
// stale snapshot back, dropping everything typed in the meantime.
{
  const harness = await createHarness();
  try {
    const panel = await mountPanel(harness);
    try {
      await panel.waitFor(() => !panel.text().includes('L:panel.loading'));
      await panel.click(panel.findButton('L:panel.new'));
      await panel.waitFor(() => panel.textarea() !== undefined);
      await panel.change('before upload');
      const filesRoute = harness.routes.get('/api/scratchpad/files');
      const original = filesRoute.fetch;
      let release = null;
      const gate = new Promise((resolve) => { release = resolve; });
      let gated = false;
      filesRoute.fetch = async (request) => {
        if (!gated && request.method === 'POST') {
          gated = true;
          await gate;
        }
        return original(request);
      };
      const fileInput = panel.find((node) => node.type === 'input' && node.props?.type === 'file' && node.props?.accept === undefined);
      assert(fileInput && typeof fileInput.props.onChange === 'function', 'the file input is present');
      const file = new File(['attachment bytes'], 'race.txt', { type: 'text/plain' });
      fileInput.props.onChange({ target: { files: [file], value: '' } });
      await panel.settle(10);
      await panel.change('before upload after');
      release();
      await panel.settle(30);
      assert(panel.textarea()?.props.value === 'before upload after', 'typing during upload is preserved');
      // Let the debounced save land, then verify the Host note carries both text and file.
      let saved = null;
      for (let i = 0; i < 100 && saved === null; i += 1) {
        await wait(15);
        const listed = await harness.request('GET', '/api/scratchpad/notes');
        saved = listed.body.notes.find((note) => note.text === 'before upload after') ?? null;
      }
      assert(saved && saved.attachments.length === 1 && saved.attachments[0].name === 'race.txt', 'the note saves with the uploaded attachment and latest text');
    } finally {
      panel.unmount();
    }
  } finally {
    await harness.cleanup();
  }
  console.log('client race (upload during typing) passed');
}

// Archiving a note while its debounced save is pending must archive the edited
// text, not overwrite it with the list's old snapshot and then let the timer
// flip the archive state back.
{
  const harness = await createHarness();
  try {
    await harness.request('POST', '/api/scratchpad/notes', { json: { note: { id: 'arch-race', text: 'old text', createdAt: 1, updatedAt: 100, attachments: [] } } });
    const panel = await mountPanel(harness);
    try {
      await panel.waitFor(() => !panel.text().includes('L:panel.loading') && cardsOf(panel).length === 1);
      const card = cardsOf(panel)[0];
      card.props.onOpen(card.props.note);
      await panel.waitFor(() => panel.textarea()?.props.value === 'old text');
      await panel.change('new text');
      card.props.onArchive(card.props.note);
      let archived = null;
      for (let i = 0; i < 100 && archived === null; i += 1) {
        await wait(15);
        const listed = await harness.request('GET', '/api/scratchpad/notes', { query: { view: 'archive' } });
        archived = listed.body.notes.find((note) => note.id === 'arch-race') ?? null;
      }
      await panel.settle(350);
      const live = await harness.request('GET', '/api/scratchpad/notes');
      const afterArchive = await harness.request('GET', '/api/scratchpad/notes', { query: { view: 'archive' } });
      const archivedNow = afterArchive.body.notes.find((note) => note.id === 'arch-race');
      assert(archivedNow && archivedNow.text === 'new text', 'the archived note carries the edited text');
      assert(!live.body.notes.some((note) => note.id === 'arch-race'), 'the archived note is not flipped back to live by a pending timer');
    } finally {
      panel.unmount();
    }
  } finally {
    await harness.cleanup();
  }
  console.log('client race (archive during debounce) passed');
}

console.log('client races test passed');
