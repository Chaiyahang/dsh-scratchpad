import { readFileSync } from 'node:fs';
import { createHarness, assert } from './helpers.mjs';
import * as plugin from '../index.js';

// Official tool plugins export `name` (dsh-tool-*); it identifies the plugin
// in Cordis diagnostics and hot-reload bookkeeping.
assert(plugin.name === 'scratchpad', 'the plugin exports its Cordis name');
assert(typeof plugin.apply === 'function', 'the plugin exports apply');

// DSH compatibility check (app-boot evaluatePluginCompatibility) reads the
// top-level engines.dsh; `dsh.engines` is not a manifest field and is ignored.
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
assert(typeof pkg.engines?.dsh === 'string' && pkg.engines.dsh.trim() !== '', 'package.json declares top-level engines.dsh');
assert(pkg.engines.dsh.includes('>=0.4.0-rc.2') && pkg.engines.dsh.includes('<0.5.0'), 'engines.dsh names the tested 0.4 line instead of accepting every future version');
assert(pkg.dsh?.engines === undefined, 'engines lives at the top level, not under dsh');

const harness = await createHarness();
try {
  // A tool whose register() throws — for example a missing output declaration,
  // which dsh-tools 0.3 rejects — is caught into a warning by the plugin's
  // registration loop. Fail the test on any such warning instead.
  assert(!harness.warnings.some((line) => line.includes('could not register')),
    `every scratchpad tool registers (got ${harness.warnings.join(' | ') || 'no warnings'})`);

  const tools = harness.tools;
  assert(tools.length === 9, 'all nine scratchpad tools are registered');
  for (const tool of tools) {
    assert(tool.name.startsWith('scratchpad_'), `${tool.name} uses the scratchpad_ prefix`);
    // dsh-tools 0.3 assertToolDefinition: output must be an object with a schema
    // and a render function, or register() throws.
    assert(tool.output !== null && typeof tool.output === 'object', `${tool.name} declares output`);
    assert(tool.output.schema !== null && typeof tool.output.schema === 'object', `${tool.name} output declares a schema`);
    assert(tool.output.schema.type === 'object', `${tool.name} output schema is a canonical object (PTC-friendly)`);
    assert(typeof tool.output.render === 'function', `${tool.name} output declares render`);
    assert(Number.isFinite(tool.timeoutMs) && tool.timeoutMs > 0, `${tool.name} carries a positive timeoutMs`);
    // Omitting host means local-host-only (HOST_UNSUPPORTED on a call that
    // targets another execution host); the scratchpad store is Host-local and
    // takes no target machine, so every tool declares 'independent'.
    assert(tool.host === 'independent', `${tool.name} declares host: independent`);
  }

  console.log('tool contract test passed');
} finally {
  await harness.cleanup();
}
