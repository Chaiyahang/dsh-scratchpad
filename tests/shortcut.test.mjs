import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

const start = source.indexOf('    const OPEN_SHORTCUTS = [');
const end = source.indexOf('    // ---------------------------------------------------------------------\n    // One-time migration', start);
if (start < 0 || end < 0) throw new Error('shortcut markers not found');
const body = source.slice(start, end);

const build = new Function('t', 'isMacPlatform', body + '\nreturn { OPEN_SHORTCUTS, NEW_SHORTCUTS, SEARCH_SHORTCUTS, shortcutCandidates, registerShortcutGroups };');
const t = (key) => 'L:' + key;
const { OPEN_SHORTCUTS, NEW_SHORTCUTS, SEARCH_SHORTCUTS, shortcutCandidates, registerShortcutGroups } = build(t, () => true);

function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
  console.log(`ok: ${message}`);
}

const sets = [
  ['open', OPEN_SHORTCUTS],
  ['new', NEW_SHORTCUTS],
  ['search', SEARCH_SHORTCUTS],
];

for (const [slot, variants] of sets) {
  const candidates = shortcutCandidates(variants, t, () => {});
  assert(candidates.length === variants.length, slot + ' candidates map 1:1');
  assert(candidates.every((candidate) => candidate.slot === slot),
    slot + ' candidates carry their slot (hint routing depends on it)');
  assert(candidates.filter((candidate) => candidate.titleHint).length === 1,
    slot + ' has exactly one title-hint candidate');
  const first = candidates[0];
  assert(first.definition.label() === 'L:' + variants[0].labelKey, 'labels resolve through the locale');
  assert(first.definition.regions.includes('editable'), 'bindings cover editable regions');
}
assert(sets.every(([, variants]) => variants.every((variant) => variant.code && variant.modifiers.length > 0)),
  'every variant declares a key and modifiers');

// DSH core registers session.fork on desktop as primary+alt+KeyF (see
// dsh-client-ui-workspace/src/shortcuts.ts). The plugin must never claim that
// combination: whichever side registers second throws, and when core loses the
// race its required client modules fail to load (GitHub issue #2).
const coreDesktopFork = 'KeyF|primary,alt';
for (const [slot, variants] of sets) {
  for (const variant of variants) {
    assert(`${variant.code}|${variant.modifiers.join(',')}` !== coreDesktopFork,
      `${slot} shortcut ${variant.id} does not collide with DSH session.fork (${coreDesktopFork})`);
  }
}

// Each slot registers only its first successful candidate. A fallback exists
// for a host that refuses the preferred combination, not as a second shortcut
// that stays in the catalog or claims a key core may want later.
{
  const candidates = [
    ...shortcutCandidates(OPEN_SHORTCUTS, t, () => {}),
    ...shortcutCandidates(NEW_SHORTCUTS, t, () => {}),
    ...shortcutCandidates(SEARCH_SHORTCUTS, t, () => {}),
  ];
  const attempted = [];
  const result = registerShortcutGroups((definition) => {
    attempted.push(definition.id);
    if (definition.id === 'scratchpad.open') throw new Error('preferred open refused');
    if (definition.id === 'scratchpad.new') throw new Error('preferred new refused');
    if (definition.id === 'scratchpad.new.alt-s') throw new Error('fallback new refused');
    return () => {};
  }, candidates);
  assert(JSON.stringify(attempted) === JSON.stringify([
    'scratchpad.open', 'scratchpad.open.alt-s',
    'scratchpad.new', 'scratchpad.new.alt-s',
    'scratchpad.search',
  ]), `registration tries candidates in order and stops each slot at its first success (attempted: ${attempted.join(', ')})`);
  assert(result.registered.map((item) => item.definition.id).join(',') === 'scratchpad.open.alt-s,scratchpad.search',
    'only successful candidates are reported as registered');
  assert(result.failures.length === 3, 'each refused candidate is reported as a failure');
  assert(result.registered.every((item) => item.hint && item.slot), 'registered candidates carry their hint and slot');
}

console.log('shortcut test passed');
