import { readFileSync } from 'node:fs';

// Pure editing-command unit tests: extracted straight from client.js, no
// textarea or DOM needed.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
  console.log(`ok: ${message}`);
}
const start = source.indexOf('function continueListOnEnter(value, start, end) {');
const end = source.indexOf('function toPlainExcerpt(text) {', start);
if (start < 0 || end < 0) throw new Error('continueListOnEnter markers not found');
const continueListOnEnter = new Function(
  `${source.slice(start, end)}\nreturn continueListOnEnter;`,
)();

// Not a list line / a selection: Enter keeps its normal newline behavior.
assert(continueListOnEnter('plain text', 10, 10) === null, 'plain text is left to the browser');
assert(continueListOnEnter('1. item', 0, 7) === null, 'a selection is left to the browser');
assert(continueListOnEnter('-not a bullet', 13, 13) === null, 'a dash without a space is not a bullet');

// Ordered lists increment, keep indentation, and handle multi-digit numbers.
let result = continueListOnEnter('1. first', 8, 8);
assert(result.text === '1. first\n2. ' && result.start === 12 && result.end === 12,
  'ordered item continues with the next number');
result = continueListOnEnter('  9. nested', 11, 11);
assert(result.text === '  9. nested\n  10. ' && result.start === 18, 'indented multi-digit item keeps indentation');
result = continueListOnEnter('a\n2. mid', 8, 8);
assert(result.text === 'a\n2. mid\n3. ' && result.start === 12, 'continuation works after a preceding line');
result = continueListOnEnter('1. mid\nnext', 6, 6);
assert(result.text === '1. mid\n2. \nnext', 'continuation on a line before another keeps the following line');

// Bullets and task items continue with their own marker.
result = continueListOnEnter('* star', 6, 6);
assert(result.text === '* star\n* ' && result.start === 9, 'star bullet continues with a star bullet');
result = continueListOnEnter('- [x] done', 10, 10);
assert(result.text === '- [x] done\n- [ ] ' && result.start === 17, 'checked task continues as an unchecked task');

// Empty items exit the list by stripping the marker (and indentation).
result = continueListOnEnter('1. ', 3, 3);
assert(result.text === '' && result.start === 0, 'empty ordered item exits the list');
result = continueListOnEnter('  - [ ] ', 8, 8);
assert(result.text === '  ' && result.start === 2, 'empty indented task leaves its indentation');
result = continueListOnEnter('1. \nrest', 3, 3);
assert(result.text === '\nrest' && result.start === 0, 'exiting an empty item keeps the following line');

console.log('list edit pure test passed');
