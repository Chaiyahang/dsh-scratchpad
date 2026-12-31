import { createHarness, assert } from './helpers.mjs';
import { mountPanel } from './client-runtime.mjs';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The panel reads the Host's runtime config so its debounce, polling and
// attachment precheck agree with the configured limits.
const harness = await createHarness(null, { saveDelayMs: 120, maxAttachmentBytes: 1024, pollIntervalMs: 1500 });
const panel = await mountPanel(harness);
try {
  await panel.waitFor(() => !panel.text().includes('L:panel.loading'));
  await panel.click(panel.findButton('L:panel.new'));
  await panel.waitFor(() => panel.textarea() !== undefined);
  await panel.change('fast save');
  await wait(170);
  const listed = await harness.request('GET', '/api/scratchpad/notes');
  assert(listed.body.notes.some((note) => note.text === 'fast save'), 'the configured save delay applies to autosave');

  let uploads = 0;
  const filesRoute = harness.routes.get('/api/scratchpad/files');
  const original = filesRoute.fetch;
  filesRoute.fetch = async (request) => { if (request.method === 'POST') uploads += 1; return original(request); };
  const fileInput = panel.find((node) => node.type === 'input' && node.props?.type === 'file' && node.props?.accept === undefined);
  const file = new File([Buffer.alloc(2048, 5)], 'too-big.bin', { type: 'application/octet-stream' });
  fileInput.props.onChange({ target: { files: [file], value: '' } });
  await panel.settle(30);
  assert(uploads === 0, 'an oversized file is refused by the client precheck without an upload request');
  assert(panel.text().includes('L:editor.rejected'), 'the rejected upload is reported');
  console.log('client config test passed');
} finally {
  panel.unmount();
  await harness.cleanup();
}
