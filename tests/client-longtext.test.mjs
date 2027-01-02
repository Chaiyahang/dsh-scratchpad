import { readFileSync } from 'node:fs';
import { createHarness, assert } from './helpers.mjs';
import { mountPanel } from './client-runtime.mjs';

// Issue #1: long notes must keep a bounded composer/editor height and scroll
// internally instead of growing the textarea to thousands of pixels.
const harness = await createHarness();
const panel = await mountPanel(harness);
try {
  await panel.waitFor(() => !panel.text().includes('L:panel.loading'));
  await panel.click(panel.findButton('L:panel.new'));
  await panel.waitFor(() => panel.textarea() !== undefined);
  panel.textareaFacade.scrollHeight = 5000;
  await panel.change('x'.repeat(2000));
  await panel.settle(20);
  const height = parseInt(panel.textareaFacade.style.height, 10);
  assert(Number.isFinite(height) && height <= 360, `long text is capped to the editor max height (got ${height})`);
  assert(panel.textareaFacade.style.height === '360px', 'the textarea height is clamped to 360px');
  console.log('client long-text test passed');
} finally {
  panel.unmount();
  await harness.cleanup();
}

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
assert(source.includes('MAX_MARKDOWN_RENDER_CHARS') && source.includes("t('editor.previewTruncated')"), 'very long Markdown previews are capped with a notice');
assert(source.includes('max-height:360px') || source.includes('max-height: min(45vh, 360px)'), 'editor/preview CSS carries a max height');
console.log('client long-text guards passed');
