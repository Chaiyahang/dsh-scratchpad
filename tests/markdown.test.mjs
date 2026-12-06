import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

const slice = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error(`missing markers ${startMarker}`);
  return source.slice(start, end);
};

const createElement = (type, props, ...children) => ({ type, props: props ?? {}, children });
const build = new Function('h', `${slice('function highlightNodes', 'function toPlainExcerpt')}; return { renderInline, renderMarkdown, wrapMarkdown, toggleLinePrefix, htmlToMarkdown };`);
const { renderInline, renderMarkdown, wrapMarkdown, toggleLinePrefix, htmlToMarkdown } = build(createElement);
const keyboard = new Function(`${slice('function toPlainExcerpt', '// ---------------------------------------------------------------------\n    // Focus requests')}; return { toPlainExcerpt, previewText, cursorStep, isEditableTarget, panelTakesDrag, isPrivateTag, applyPrivate, MAX_TAGS, parseQuery };`)();
const { toPlainExcerpt: excerpt, previewText, cursorStep, isEditableTarget, panelTakesDrag, isPrivateTag, applyPrivate, MAX_TAGS, parseQuery } = keyboard;

function assert(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
  console.log(`ok: ${message}`);
}

function flatten(nodes, out = []) {
  for (const node of nodes) {
    if (Array.isArray(node)) {
      flatten(node, out);
      continue;
    }
    if (typeof node === 'string') {
      out.push(node);
      continue;
    }
    out.push(`${node.type}${node.props.checked === true ? '[x]' : node.props.checked === false ? '[ ]' : ''}`);
    flatten(node.children, out);
  }
  return out;
}

let toggled = [];
let blocks = renderMarkdown('- [ ] first\n- [x] second\n- plain\n\n# Title\n\n**bold** and `code`', (line) => toggled.push(line), 'Task');
let marks = flatten(blocks);
assert(marks.includes('input[ ]') && marks.includes('input[x]'), 'task checkboxes carry checked state');
assert(blocks.filter((block) => block.type === 'div').length === 2, 'two task rows');
blocks[0].children[0].props.onChange();
assert(toggled.length === 1 && toggled[0] === 0, 'toggle reports the raw source line index');
assert(marks.includes('h2') && marks.includes('strong') && marks.includes('code'), 'heading, bold and inline code render');

blocks = renderMarkdown('```js\nconst a = 1;\n```\n\nafter', () => {}, 'Task', 'Copy');
assert(blocks[0].type === 'div' && blocks[0].props.className === 'dsh-sp__mdPreWrap', 'fenced code renders inside a copy wrapper');
const pre = blocks[0].children.find((child) => child.type === 'pre');
assert(pre.children[0].children[0] === 'const a = 1;', 'fenced code block keeps its body');
const copyBtn = blocks[0].children.find((child) => child.type === 'button');
assert(copyBtn && copyBtn.children[0] === 'Copy', 'the code block carries a copy button');
assert(blocks[1].type === 'p' && flatten([blocks[1]]).includes('after'), 'paragraph after the fence');

blocks = renderMarkdown('1. one\n2. two\n\n> quote\n\nplain line one\nplain line two', () => {}, 'Task');
assert(blocks.some((block) => block.type === 'ol' && block.children[0].length === 2), 'ordered list');
assert(blocks.some((block) => block.type === 'blockquote'), 'blockquote');
const paragraph = blocks.find((block) => block.type === 'p');
assert(paragraph && flatten([paragraph]).join('').includes('plain line one\nplain line two'), 'consecutive lines stay one paragraph');

for (const sample of ['', '\n\n', '- [ ]', '#', '> ', '```', '---', '* * *', 'text\n```\ncode', '- a\n- b\n\n1. c\n\n# d']) {
  renderMarkdown(sample, () => {}, 'Task');
}
const random = Array.from({ length: 200 }, () => '- [x]'.slice(0, Math.floor(Math.random() * 8))).join('\n');
renderMarkdown(random, () => {}, 'Task');
assert(true, 'parser terminates on edge-case and random input');

assert(excerpt('- [x] done\n- [ ] open\n## Head') === '☑ done\n☐ open\nHead', 'card excerpt swaps markers for glyphs');

// Cards are built from the head of a note, whatever its size.
assert(previewText('short note') === 'short note', 'a short text is its own preview');
const manyLines = 'first line\n' + 'line\n'.repeat(1000);
const head = previewText(manyLines);
assert(head === 'first line\n' + 'line\n'.repeat(396) + 'line',
  'a long text is cut after its last complete line inside the head');
assert(previewText('x'.repeat(5000)).length === 2000, 'one very long line is cut at the head limit');
const inline = flatten(renderInline('a **b** `c` *d* e'));
assert(inline.join('|') === 'a |strong|b| |code|c| |em|d| e', 'inline tokens map to elements');

const bare = renderInline('看 https://example.com/a。 next').find((node) => node.type === 'a');
assert(bare && bare.props.href === 'https://example.com/a', 'a bare URL becomes a link without trailing punctuation');
assert(bare.props.rel === 'noopener noreferrer', 'links carry rel=noopener');
assert(typeof bare.props.onClick === 'function', 'links open through the panel opener');
assert(renderInline('https://example.com/a。 next').at(-1) === '。 next', 'trailing punctuation stays text');
const cjk = renderInline('看 https://example.com/a，然后').find((node) => node.type === 'a');
assert(cjk && cjk.props.href === 'https://example.com/a', 'full-width punctuation ends a bare URL');

const labelled = renderInline('[label](https://example.com/x?y=1)').find((node) => node.type === 'a');
assert(labelled && labelled.props.href === 'https://example.com/x?y=1' && flatten([labelled]).includes('label'),
  'markdown links render with their label');
const hostile = renderInline('[x](javascript:alert(1)) [y](/relative) z');
assert(!hostile.some((node) => node.type === 'a'), 'non-http(s) targets stay literal text');
// mailto: is not an anchor anywhere: the desktop shell blocks that scheme, so
// a link would look clickable and do nothing. Its label survives as text.
const mail = renderInline('write to [Anne](mailto:anne@example.com) soon');
assert(!mail.some((node) => node?.type === 'a') && flatten([mail]).join('').includes('Anne'), 'a mailto link renders as its label, not as a dead link');
assert(htmlToMarkdown('<p>mail <a href="mailto:a@b.c">a@b.c</a> and <a href="https://x.y">site</a></p>').trim() === 'mail a@b.c and [site](https://x.y)',
  'a pasted mailto link keeps only its text; an http link still converts');
assert(renderInline('~~gone~~ kept').some((node) => node.type === 'del'), 'strikethrough renders');

const emptyWrap = wrapMarkdown('abc', 1, 1, '**');
assert(emptyWrap.text === 'a****bc' && emptyWrap.start === 3 && emptyWrap.end === 3,
  'an empty selection inserts the marker pair with the caret inside');
const wrappedSel = wrapMarkdown('abc', 1, 2, '**');
assert(wrappedSel.text === 'a**b**c' && wrappedSel.start === 3 && wrappedSel.end === 4,
  'a selection gets wrapped and stays selected');
const unwrapped = wrapMarkdown('a**b**c', 1, 6, '**');
assert(unwrapped.text === 'abc' && unwrapped.start === 1 && unwrapped.end === 2,
  'unwrapping removes the marker pair and keeps the inner selection');

const hits = flatten(renderInline('Hello WORLD, **wor** `wor`', 'wor'));
assert(hits.filter((token) => token === 'mark').length === 3, 'search hits become <mark> spans inside plain, bold and code text');
assert(hits.join('').includes('WORLD'), 'marks keep the original casing of the hit');
assert(flatten(renderInline('abc def', '')).every((token) => token !== 'mark'), 'no needle renders no marks');
assert(flatten(renderInline('abc abc', 'abc')).filter((token) => token === 'mark').length === 2, 'every occurrence is marked');

const wideHit = flatten(renderInline('ＷＯＲＬＤ news', 'world'));
assert(wideHit.filter((token) => token === 'mark').length === 1, 'a half-width needle marks full-width text (length-preserving fold)');
assert(wideHit.join('').includes('ＷＯＲＬＤ'), 'marks keep the original full-width characters');
assert(wideHit.join('').includes('ｗｏｒｌｄ') === false, 'the mark does not rewrite the source text');
assert(flatten(renderInline('ﬁne text', 'fine')).every((token) => token !== 'mark'),
  'a length-changing fold cannot index the source and falls back to plain matching');

let prefix = toggleLinePrefix('one\ntwo', 0, 7, 'ul');
assert(prefix.text === '- one\n- two', 'ul applies to every selected line');
prefix = toggleLinePrefix(prefix.text, 0, prefix.text.length, 'ul');
assert(prefix.text === 'one\ntwo', 'a second ul click removes the markers again');
prefix = toggleLinePrefix('one\ntwo', 0, 7, 'ol');
assert(prefix.text === '1. one\n2. two', 'ol numbers the lines by position');
prefix = toggleLinePrefix('1. one\n2. two', 0, prefix.text.length, 'ol');
assert(prefix.text === 'one\ntwo', 'an ol click on a numbered list strips the numbers');
prefix = toggleLinePrefix('## Head\nplain', 0, 13, 'ul');
assert(prefix.text === '- Head\n- plain', 'an existing block marker is replaced by the target one');
prefix = toggleLinePrefix('# One\n### Two', 0, prefix.text.length, 'heading');
assert(prefix.text === 'One\nTwo', 'a heading click replaces any heading level and a second click clears it');
prefix = toggleLinePrefix('- a\n\n- b', 0, 8, 'ul');
assert(prefix.text === 'a\n\nb', 'blank lines stay blank when toggling a list');
prefix = toggleLinePrefix('', 0, 0, 'ul');
assert(prefix.text === '- ' && prefix.start === 0 && prefix.end === 2, 'an empty editor gets the marker inserted');
prefix = toggleLinePrefix('task line', 0, 9, 'heading');
assert(prefix.text === '## task line', 'heading applies the H2 marker');
prefix = toggleLinePrefix('one\ntwo', 0, 7, 'task');
assert(prefix.text === '- [ ] one\n- [ ] two', 'task applies the checkbox marker to every line');
prefix = toggleLinePrefix(prefix.text, 0, prefix.text.length, 'task');
assert(prefix.text === 'one\ntwo', 'a second task click removes the checkboxes');
prefix = toggleLinePrefix('- done', 0, 6, 'task');
assert(prefix.text === '- [ ] done', 'task converts a bullet line');
prefix = toggleLinePrefix('- [x] done', 0, 10, 'task');
assert(prefix.text === 'done', 'a task click on a checked box clears the marker');

const tableBlocks = renderMarkdown('| a | b |\n| --- | ---: |\n| 1 | 2 |', () => {}, 'Task');
const tableWrap = tableBlocks.find((block) => block.type === 'div');
assert(tableWrap !== undefined, 'a GFM table renders inside a scroll wrapper');
const tableMarks = flatten([tableWrap]);
assert(tableMarks.includes('table') && tableMarks.includes('th') && tableMarks.includes('td'),
  'table header and body cells render');
const aligned = tableWrap.children.find((node) => node.type === 'table').children[0].children[0].children.flat()[1];
assert(aligned.props.style && aligned.props.style.textAlign === 'right', 'separator colons map to cell alignment');
assert(renderMarkdown('| just one line', () => {}, 'Task').every((block) => block.type !== 'div'),
  'a lone pipe line is not a table');

const converted = htmlToMarkdown('<h2>Title</h2><p>hello <b>world</b> &amp; friends</p><ul><li>one</li><li>two</li></ul>');
assert(converted !== null && converted.includes('## Title'), 'headings convert');
assert(converted.includes('**world**') && converted.includes('& friends'), 'bold and entities convert');
assert(converted.includes('- one') && converted.includes('- two'), 'list items convert');
const linked = htmlToMarkdown('<p>see <a href="https://example.com/x">the docs</a></p>');
assert(linked.includes('[the docs](https://example.com/x)'), 'links convert to markdown');
const tableHtml = htmlToMarkdown('<table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>2</td></tr></table>');
assert(tableHtml.includes('| a | b |') && tableHtml.includes('| --- | --- |') && tableHtml.includes('| 1 | 2 |'),
  'tables convert to GFM');
assert(htmlToMarkdown('<p>just text, no formatting</p>') === null,
  'unformatted HTML declines so the default paste keeps working');

assert(cursorStep('ArrowDown') === 1 && cursorStep('ArrowUp') === -1 && cursorStep('Enter') === 0,
  'cursor step maps only the arrow keys');
assert(isEditableTarget({ tagName: 'TEXTAREA' }) && isEditableTarget({ tagName: 'INPUT' })
  && isEditableTarget({ tagName: 'DIV', isContentEditable: true }) && !isEditableTarget({ tagName: 'DIV' })
  && !isEditableTarget(null),
  'editable targets are detected so their keys are never hijacked');

// Drag and drop: the panel claims every drag but plain text aimed at a text
// field. A link left to the page would navigate away from the panel.
const carries = (...types) => ({ types });
assert(panelTakesDrag(carries('Files'), { tagName: 'DIV' }), 'a file drop is handled');
assert(panelTakesDrag(carries('Files'), { tagName: 'TEXTAREA' }), 'a file dropped on the editor is handled too');
assert(panelTakesDrag(carries('text/uri-list', 'text/plain'), { tagName: 'DIV' }), 'a link dropped on the panel is claimed, never left to navigate');
assert(panelTakesDrag(undefined, { tagName: 'DIV' }), 'a drag that reports no types is claimed');
assert(!panelTakesDrag(carries('text/plain'), { tagName: 'TEXTAREA' }), 'text dropped on the editor is inserted by the browser');
assert(!panelTakesDrag(carries('text/plain'), { tagName: 'DIV', isContentEditable: true }), 'text dropped on a rich-text field is inserted by the browser');
assert(!panelTakesDrag(carries('text/uri-list'), { tagName: 'TEXTAREA' }), 'a link dropped on the editor is left to the browser, which inserts it as text rather than navigating');

// The private tag rule mirrors the Host's: width- and case-insensitive.
assert(['私密', 'private', 'Private', 'Ｐｒｉｖａｔｅ'].every(isPrivateTag) && !['工作', 'privacy', 'privateering', ''].some(isPrivateTag),
  'private tags are recognised the same way the Host does');

// The 私密 switch sets and clears the marker, whichever spelling it was set in.
assert(applyPrivate([], true, '私密').join('|') === '私密', 'marking private appends the marker');
assert(applyPrivate(['工作'], true, '私密').join('|') === '工作|私密', 'existing tags are kept');
assert(applyPrivate(['私密', '工作'], false, '私密').join('|') === '工作', 'unmarking removes the marker and keeps the rest');
assert(applyPrivate(['private', '工作'], false, '私密').join('|') === '工作', 'unmarking clears the other spelling too');
assert(applyPrivate(['Ｐｒｉｖａｔｅ'], false, '私密').length === 0, 'a full-width spelling is cleared as well');
assert(applyPrivate(['私密'], true, 'private').join('|') === '私密', 'marking an already-private note does not add a second marker');
assert(applyPrivate(Array.from({ length: MAX_TAGS - 1 }, (_, index) => 't' + index), true, '私密').length === MAX_TAGS,
  'the marker fits in the last free slot');
assert(applyPrivate(Array.from({ length: MAX_TAGS }, (_, index) => 't' + index), true, '私密') === null,
  'at the tag cap the switch reports that it does not fit');

const previewHits = renderMarkdown('hello **world**', () => {}, 'Task', 'Copy', 'world');
assert(flatten(previewHits).includes('mark'), 'preview search needle highlights inside markdown');
assert(flatten(renderMarkdown('hello world', () => {}, 'Task', 'Copy', '')).every((token) => token !== 'mark'),
  'no needle in preview renders no marks');

const parsed = parseQuery('买牛奶 after:7d');
assert(parsed.needle === '买牛奶' && parsed.after > 0 && parsed.before === 0, 'after tokens split from the needle');
const parsedAbs = parseQuery('报销 before:2026-12-01 after:2026-11-01');
assert(parsedAbs.needle === '报销' && parsedAbs.after > 0 && parsedAbs.before > parsedAbs.after, 'absolute date tokens parse');
const plainQ = parseQuery('just words here');
assert(plainQ.needle === 'just words here' && plainQ.after === 0 && plainQ.before === 0, 'queries without tokens pass through');

const quotedQ = parseQuery('"V4.1 发布" todo');
assert(quotedQ.terms.length === 2 && quotedQ.terms[0] === 'V4.1 发布' && quotedQ.terms[1] === 'todo',
  'a quoted phrase stays one term, spaces included');
const andTerms = parseQuery('review tests');
assert(andTerms.terms.length === 2 && andTerms.needle === 'review tests', 'unquoted words become separate AND terms');
const strayQuotes = parseQuery('"unclosed phrase');
assert(strayQuotes.terms.join(' ') === 'unclosed phrase', 'an unterminated quote still yields terms');

console.log('markdown test passed');
