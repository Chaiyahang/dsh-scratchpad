import { readFileSync } from 'node:fs';

// Regression tests for Markdown list continuation in the editor. The keydown
// callback is pulled out of client.js and run against a fake textarea, the
// same way the other client tests exercise helpers without a browser.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
  console.log(`ok: ${message}`);
}

function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error(`missing markers ${startMarker} / ${endMarker}`);
  return source.slice(start, end);
}

// --- The real onEditorKeyDown callback, wired to a fake textarea ---
const continueListOnEnter = new Function(
  `${slice('function continueListOnEnter(value, start, end) {', 'function toPlainExcerpt(text) {')}
  return continueListOnEnter;`,
)();
let applied = null;
const textareaRef = { current: null };
const useCallback = (fn) => fn;
const onEditorKeyDown = new Function(
  'textareaRef', 'continueListOnEnter', 'applyMarkdownEdit', 'startDraft', 'wrapSelection', 'flush', 'useCallback',
  `${slice('const onEditorKeyDown = useCallback((event) => {', '}, [startDraft, wrapSelection, flush, applyMarkdownEdit]);')}
  }, [startDraft, wrapSelection, flush, applyMarkdownEdit]); return onEditorKeyDown;`,
)(textareaRef, continueListOnEnter, (result) => { applied = result; }, () => {}, () => {}, () => {}, useCallback);

function pressEnter(value, selectionStart, selectionEnd = selectionStart) {
  applied = null;
  let prevented = false;
  textareaRef.current = { value, selectionStart, selectionEnd };
  onEditorKeyDown({
    key: 'Enter', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
    preventDefault() { prevented = true; },
  });
  return { prevented, applied };
}

// The reported bug: Enter at the end of a numbered line wiped the line. The
// empty-item branch tested value.slice(start, lineEnd), which is always ''
// at line end, so every non-empty item was mistaken for an empty one and its
// text was dropped instead of inserting "2. ".
const doc = '信用卡销卡\n\n我的：\n1. 中信银行信用卡-已销\n\n媳妇的：\n1. ';
const numbered = '1. 中信银行信用卡-已销';
const caret = doc.indexOf(numbered) + numbered.length;
let result = pressEnter(doc, caret);
assert(result.prevented && result.applied !== null, 'Enter at the end of a numbered item is handled by the editor');
assert(result.applied.text === '信用卡销卡\n\n我的：\n1. 中信银行信用卡-已销\n2. \n\n媳妇的：\n1. ',
  'Enter at the end of a numbered item keeps the line and continues with 2.');
assert(result.applied.start === caret + 4 && result.applied.end === caret + 4,
  'the caret lands after the inserted "2. " prefix');

// The same wipe happened for bullets and task items, and for a note that is
// one line long the whole note was emptied (which then moves it to the trash).
result = pressEnter('1. 买菜', 6);
assert(result.applied.text === '1. 买菜\n2. ', 'a single-line numbered note continues instead of becoming empty');
result = pressEnter('- 买菜', 4);
assert(result.applied.text === '- 买菜\n- ', 'Enter at the end of a bullet keeps the line and continues the bullet');
result = pressEnter('- [ ] 买菜', 8);
assert(result.applied.text === '- [ ] 买菜\n- [ ] ', 'Enter at the end of a task keeps the line and continues the checkbox');

// A genuinely empty item still exits the list.
result = pressEnter('1. ', 3);
assert(result.applied.text === '' && result.applied.start === 0, 'Enter on an empty numbered item strips the marker');
result = pressEnter('1. \nnext', 3);
assert(result.applied.text === '\nnext', 'exiting an empty item keeps the following line');
result = pressEnter('- [ ] ', 6);
assert(result.applied.text === '', 'Enter on an empty task strips the checkbox');

// Splitting an item in the middle still works.
result = pressEnter('1. 买菜', 4);
assert(result.applied.text === '1. 买\n2. 菜', 'Enter mid-line splits the item and numbers the tail');

// --- Toolbar block buttons leave the caret on the line instead of selecting it ---
const toggleLinePrefix = new Function(
  `${slice('function toggleLinePrefix(text, start, end, kind) {', 'function toPlainExcerpt(text) {')}
  return toggleLinePrefix;`,
)();
const toggleBlock = new Function(
  'textareaRef', 'toggleLinePrefix', 'applyMarkdownEdit', 'useCallback',
  `${slice('const toggleBlock = useCallback((kind) => {', '}, [applyMarkdownEdit]);')}
  }, [applyMarkdownEdit]); return toggleBlock;`,
)(textareaRef, toggleLinePrefix, (next) => { applied = next; }, useCallback);

textareaRef.current = { value: 'abc', selectionStart: 0, selectionEnd: 3 };
toggleBlock('ol');
assert(applied.text === '1. abc', 'the ol button prefixes the line');
assert(applied.start === 6 && applied.end === 6,
  'a one-line toggle parks the caret at the end of the rewritten line instead of selecting it');

// The exact toolbar → Enter flow now continues with 2.
result = pressEnter(applied.text, applied.start, applied.end);
assert(result.applied.text === '1. abc\n2. ', 'pressing Enter right after the ol button continues with 2.');

// A second click still toggles the line back.
textareaRef.current = { value: '1. abc', selectionStart: 6, selectionEnd: 6 };
toggleBlock('ol');
assert(applied.text === 'abc' && applied.start === 3 && applied.end === 3,
  'a second click on the same line removes the marker again');

// A multi-line selection still stays selected so a second click toggles every line back.
textareaRef.current = { value: 'one\ntwo', selectionStart: 0, selectionEnd: 7 };
toggleBlock('ul');
assert(applied.text === '- one\n- two' && applied.start === 0 && applied.end === 11,
  'a multi-line toggle keeps the rewritten lines selected');

console.log('list continuation test passed');