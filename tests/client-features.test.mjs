import { readFileSync } from 'node:fs';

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

// --- Pure helpers behind text preview, single-note Markdown, and history diff ---
const helpers = new Function(`${slice('const TEXT_PREVIEW_LIMIT = 200 * 1024;', 'const DICTS = {')}
${slice('function isTextAttachment(attachment) {', 'function formatSize(bytes) {')}
return { isTextAttachment, noteMarkdownFileName, diffLines };`)();

const { isTextAttachment, noteMarkdownFileName, diffLines } = helpers;

// Text-like attachments preview as read-only text; images and PDFs keep their own viewers.
assert(isTextAttachment({ name: 'notes.md', type: '' }), '.md with no MIME type previews as text');
assert(isTextAttachment({ name: 'a.txt', type: 'text/plain' }), 'text/plain previews as text');
assert(isTextAttachment({ name: 'data.json', type: 'application/json' }), 'JSON previews as text');
assert(isTextAttachment({ name: 'config', type: 'application/yaml' }), 'YAML previews as text');
assert(isTextAttachment({ name: 'Makefile.log', type: '' }), 'extension fallback works');
assert(!isTextAttachment({ name: 'photo.png', type: 'image/png', kind: 'image' }), 'images are not text');
assert(!isTextAttachment({ name: 'doc.pdf', type: 'application/pdf' }), 'PDF is not text');
assert(!isTextAttachment({ name: 'x.md', type: 'application/pdf' }), 'a PDF type wins over a .md name');
assert(!isTextAttachment({ name: 'archive.zip', type: 'application/zip' }), 'zip is not text');
assert(!isTextAttachment({ name: 'blob', type: '' }), 'unknown extension without type is not text');

assert(noteMarkdownFileName({ text: '# Hello world\nbody' }) === 'Hello world.md', 'first heading becomes the .md file name');
assert(noteMarkdownFileName({ text: 'a/b:c*d?\nnext' }) === 'a b c d.md', 'filesystem-unsafe characters are folded');
assert(noteMarkdownFileName({ text: '2024年计划\n- x' }) === '2024年计划.md', 'a leading year is not stripped as a list marker');
assert(noteMarkdownFileName({ text: '   \n\n' }) === 'note.md', 'empty notes fall back to note.md');
assert(noteMarkdownFileName({ text: 'x'.repeat(80) }).length === 43, 'long first lines truncate to 40 characters + .md');
assert(noteMarkdownFileName(null) === 'note.md', 'null input is safe');

const same = diffLines('a\nb\nc', 'a\nb\nc');
assert(same.truncated === false && same.rows.every((row) => row.kind === 'same'), 'identical texts produce only unchanged rows');

const replace = diffLines('a\nb\nc', 'a\nB\nc');
assert(replace.rows.some((row) => row.kind === 'del' && row.text === 'b'), 'old line is marked removed');
assert(replace.rows.some((row) => row.kind === 'add' && row.text === 'B'), 'new line is marked added');
assert(replace.rows.filter((row) => row.kind === 'same').length === 2, 'unchanged context stays');

const crlf = diffLines('a\r\nb\r\nc', 'a\nb\nc');
assert(crlf.rows.every((row) => row.kind === 'same'), 'CRLF and LF versions compare equal');

const appended = diffLines('one', 'one\ntwo');
assert(appended.rows[0].kind === 'same' && appended.rows[1].kind === 'add' && appended.rows[1].text === 'two',
  'tail insertion is a single add row');

const removed = diffLines('one\ntwo', 'one');
assert(removed.rows.some((row) => row.kind === 'del' && row.text === 'two'), 'deleted tail line is reported');

const longSame = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
const folded = diffLines(longSame + '\nold tail', longSame + '\nnew tail');
assert(folded.rows.some((row) => row.kind === 'skip' && row.count === 16), 'long unchanged runs fold to context + a skip row');
assert(folded.rows[0].kind === 'same' && folded.rows[1].kind === 'same' && folded.rows[2].kind === 'skip',
  'the folded output keeps two leading context lines');
assert(folded.rows.some((row) => row.kind === 'del' && row.text === 'old tail')
  && folded.rows.some((row) => row.kind === 'add' && row.text === 'new tail'), 'the changed tail still shows');

const huge = diffLines(Array.from({ length: 2001 }, (_, i) => String(i)).join('\n'), 'x');
assert(huge.truncated === true && huge.rows === null, 'texts over the line cap report truncated instead of diffing');

const blockA = Array.from({ length: 600 }, (_, i) => `a${i}`).join('\n');
const blockB = Array.from({ length: 600 }, (_, i) => `b${i}`).join('\n');
const bigMiddle = diffLines(blockA, blockB);
assert(bigMiddle.truncated === false && bigMiddle.rows[0].kind === 'del'
  && bigMiddle.rows.some((row) => row.kind === 'add'), 'oversized DP tables fall back to removed block + added block');

// --- downloadTextFile: a generated .md lands as a real download ---
const clicks = [];
let released = null;
let written = null;
const anchor = { set href(value) {}, download: '', click() { clicks.push(this.download); }, remove() {} };
const fakeDocument = { createElement: (tag) => (tag === 'a' ? anchor : {}), body: { appendChild() {} } };
const fakeUrl = {
  createObjectURL: (blob) => { written = blob; return 'blob:md'; },
  revokeObjectURL: (url) => { released = url; },
};
const fakeWindow = { setTimeout: (fn) => fn() };
const downloadTextFile = new Function('document', 'URL', 'window',
  `${slice('function downloadTextFile(text, fileName) {', '    // ---------------------------------------------------------------------\n    // Handoff to the conversation composer')} return downloadTextFile;`)(
  fakeDocument, fakeUrl, fakeWindow);
downloadTextFile('# 标题\n正文', '标题.md');
assert(clicks.length === 1 && clicks[0] === '标题.md', 'the .md file downloads under the note-derived name');
assert(written !== null && written.size > 0, 'the note text is wrapped in a Blob');
assert(released === 'blob:md', 'the object URL is revoked after the download');

// --- Wiring in the panel ---
assert(source.includes('attachment.kind === \'image\' || attachment.type === \'application/pdf\' || isTextAttachment(attachment)'),
  'text attachments are clickable in the feed and editor');
assert(source.includes('blob.slice(0, TEXT_PREVIEW_LIMIT)') && source.includes('t(\'lightbox.textTruncated\')'),
  'text preview caps the read and says when it truncated');
assert(source.includes('h(TextPreview, { key: attachment.id, attachment, t })'), 'Lightbox renders TextPreview for text files');
assert(source.includes('onCopyText: copyNoteText') && source.includes('onExportMd: exportNoteMarkdown'),
  'note cards are wired to copy-text and export-md');
assert(source.includes('drafts = conversation.createDrafts(sessionId, files, uploadImages);'),
  'createDrafts receives the official third uploadImages argument');
assert(source.includes('diffLines(entry.text, editor.text)') && source.includes('setDiffHistory('),
  'history entries diff against the current editor text');
assert(source.includes('function downloadTextFile(text, fileName) {') && source.includes('downloadTextFile(full.text, noteMarkdownFileName(full))'),
  'single-note Markdown download is client-side');

console.log('client features test passed');
