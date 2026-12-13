import { readFileSync } from 'node:fs';
import { assert } from './helpers.mjs';

// Two of the panel's parsers run on its own thread over text it did not
// choose: htmlToMarkdown over whatever a page put on the clipboard, and
// renderInline over whatever a note holds. Each used one backtracking regex
// that rescanned the rest of the text per failing start — quadratic, so a few
// hundred KB of "<a <a <a …" or "[a[a[a…" froze the panel for minutes. Both
// are scanned linearly now; this pins that, and the conversion they kept.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const slice = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error(`missing markers ${startMarker}`);
  return source.slice(start, end);
};
const createElement = (type, props, ...children) => ({ type, props: props ?? {}, children });
const { renderInline, htmlToMarkdown } = new Function('h', `${slice('function highlightNodes', 'function toPlainExcerpt')}; return { renderInline, htmlToMarkdown };`)(createElement);

// --- Cost ---
// The limits are loose on purpose (the old code took 63–154 s for these
// inputs, the new one a few milliseconds), so a slow CI runner cannot fail
// them while a reintroduced rescan cannot pass.
const LIMIT_MS = 2000;
const within = (label, run) => {
  const started = performance.now();
  run();
  const elapsed = performance.now() - started;
  assert(elapsed < LIMIT_MS, `${label} finishes in under ${LIMIT_MS} ms (${elapsed.toFixed(0)} ms)`);
};
within('htmlToMarkdown on 500,000 characters of unterminated tags', () => htmlToMarkdown('<a '.repeat(166_666)));
within('htmlToMarkdown on 500,000 characters of unterminated script elements', () => htmlToMarkdown('<script '.repeat(62_500)));
within('htmlToMarkdown on 500,000 characters of one unclosed tag', () => htmlToMarkdown('<a ' + 'x'.repeat(499_997)));
within('renderInline on 200,000 characters of unclosed link labels', () => renderInline('[a'.repeat(100_000), []));
within('renderInline on 200,000 characters of unclosed link targets', () => renderInline('[a](b'.repeat(50_000), []));
within('renderInline on a 200,000-character note with an ordinary shape', () => renderInline('see [docs](https://example.com/x) and https://example.com/y\n'.repeat(3_500), ['docs']));

// --- The conversion is the one the regexes used to give ---
const cases = [
  ['<script>alert(1)</script><b>c</b>', '**c**\n'],
  ['<p>a<script>x</script>b</p>', null],
  ['<SCRIPT>x</SCRIPT><b>y</b>', '**y**\n'],
  ['<style>p{color:red}</style><b>c</b>', '**c**\n'],
  ['<b>bold</b >', '**bold**\n'],
  ['<<a href="q">z</a>>', '<z>\n'],
  ['<3 hearts and <b>bold</b>', '<3 hearts and **bold**\n'],
  ['<a href="a>b">t</a>', 'b">t\n'],
];
for (const [html, markdown] of cases) {
  assert(htmlToMarkdown(html) === markdown, `${JSON.stringify(html)} still converts to ${JSON.stringify(markdown)}`);
}
// An element left open stays in the text, as it did, instead of swallowing the rest.
assert(htmlToMarkdown('<script>never closed <b>a</b>').includes('never closed **a**'), 'an unclosed script element is kept as text');
// A "<" with no ">" after it ends the scan: it and what follows stay text.
assert(htmlToMarkdown('<b>a</b> and <unclosed') === '**a** and <unclosed\n', 'a "<" that opens no closed tag stays text, with the rest');

// Links keep rendering as before; only text that never closes a link is
// treated differently (as literal text instead of a truncated link).
const flat = (nodes) => (Array.isArray(nodes) ? nodes : [nodes]).map((node) => (typeof node === 'string' ? node : `${node.type}(${node.props.href ?? ''})`)).join('');
assert(flat(renderInline('see [docs](https://example.com/x) now', [])) === 'see a(https://example.com/x) now', 'a link renders as an anchor');
assert(flat(renderInline('![alt](https://example.com/i.png)', [])) === '!a(https://example.com/i.png)', 'an image syntax keeps rendering its target as a link');
assert(flat(renderInline('go https://example.com/a_b_c.', [])) === 'go a(https://example.com/a_b_c).', 'a bare URL renders as before, its trailing period left as text');

console.log('parser cost test passed');
