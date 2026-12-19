import { createHarness, assert } from './helpers.mjs';

// Contract check against the REAL `@deepseek-ai/dsh-tools` registry. The test
// script's `npm test` passes without the package (it is not a runtime
// dependency); CI installs `@deepseek-ai/dsh-tools@next` before `npm test`, so
// the check runs there. Locally, to run it:
//
//   npm install --no-save --no-package-lock @deepseek-ai/dsh-tools@next
//   npm test
//
// A missing package prints a skip line and exits 0; a present package that
// rejects any tool fails the suite.
let ToolsService;
let Context;
try {
  ({ ToolsService } = await import('@deepseek-ai/dsh-tools'));
  ({ Context } = await import('@deepseek-ai/cordis'));
} catch (error) {
  console.log('real-tools-contract skipped: @deepseek-ai/dsh-tools is not installed ('
    + (error instanceof Error ? error.message.split('\n')[0] : String(error)) + ')');
}

if (ToolsService !== undefined && Context !== undefined) {
  const harness = await createHarness();
  try {
    assert(harness.tools.length === 9, `all nine tools were captured (got ${harness.tools.length})`);
    // Same wiring the official runtime uses: a root Context, a systemPrompt
    // stub for the registration prompt section, and the real ToolsService.
    const root = new Context();
    root.provide('systemPrompt', { tools: () => () => {}, register: () => () => {} });
    const registry = new ToolsService(root);
    let ok = 0;
    const failures = [];
    for (const definition of harness.tools) {
      try {
        registry.register(definition);
        ok += 1;
      } catch (error) {
        failures.push(`${definition.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    assert(failures.length === 0, `real ToolsService.register accepts every tool (${failures.join(' | ') || 'no failures'})`);
    assert(ok === 9, `real ToolsService.register registered 9 tools (got ${ok})`);
    console.log('real tools contract test passed (real @deepseek-ai/dsh-tools registry)');
  } finally {
    await harness.cleanup();
  }
}