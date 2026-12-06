import { readFileSync } from 'node:fs';
import { assert } from './helpers.mjs';

// Guards on the client half that need no browser: the download helper that
// replaced link navigation for exports, the two UI dictionaries, and a few
// decisions that are easiest to pin where they are written.
const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const slice = (startMarker, endMarker) => {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  if (start < 0 || end < 0) throw new Error(`missing markers ${startMarker}`);
  return source.slice(start, end);
};

// --- downloadResponse ---
// A refused export must surface as a message. As a link it used to navigate
// the panel to the raw error body.
const clicks = [];
let released = null;
const anchor = { set href(value) {}, click() { clicks.push(this.download); }, remove() {} };
const fakeDocument = { createElement: (tag) => (tag === 'a' ? anchor : {}), body: { appendChild() {} } };
const fakeUrl = { createObjectURL: (blob) => `blob:${blob.size}`, revokeObjectURL: (url) => { released = url; } };
const fakeWindow = { setTimeout: (fn) => fn() };
const downloadResponse = new Function('document', 'URL', 'window',
  `${slice('    async function downloadResponse(response, fileName) {', '    /** Combined snapshot:')} return downloadResponse;`)(fakeDocument, fakeUrl, fakeWindow);

const refused = await downloadResponse(
  { ok: false, status: 413, json: async () => ({ ok: false, error: { message: 'export exceeds 100 MB of attachments' } }) },
  'x.json',
).catch((error) => error);
assert(refused instanceof Error && refused.message === 'export exceeds 100 MB of attachments' && refused.status === 413,
  'a refused export throws the server\'s message together with its status');
assert(clicks.length === 0, 'a refused export downloads nothing');

const bare = await downloadResponse({ ok: false, status: 500, json: async () => { throw new Error('not JSON'); } }, 'x.json').catch((error) => error);
assert(bare instanceof Error && bare.message === 'HTTP 500' && bare.status === 500, 'an error body that is not JSON still reports the status');

await downloadResponse({ ok: true, blob: async () => ({ size: 12 }) }, 'scratchpad-20261205-000000.json');
assert(clicks.length === 1 && clicks[0] === 'scratchpad-20261205-000000.json' && released === 'blob:12',
  'a finished export downloads under the given name and releases its object URL');

// --- Where the panel's decisions are written ---
assert(!source.includes("href: API + '/export?attachments=1'"), 'export all no longer navigates to the API');
assert(source.includes('body: JSON.stringify({ all: true })'), 'export all goes through the POST channel, like the selection export');
assert(source.indexOf('file.size > IMPORT_MAX_BYTES') < source.indexOf('document = JSON.parse(await file.text())'),
  'an oversized backup is refused before it is read');
assert(source.includes('notes: staged.document.notes.slice(0, MAX_IMPORT_NOTES)'), 'a truncated import sends only the notes that will land');
assert(!source.includes('function highlightTerms'), 'the dead highlightTerms helper is gone');
assert(source.split('.dsh-sp__noteTools{display:flex').length - 1 === 1, 'the card tools base rule is declared once');

// --- Dictionaries: every UI string exists in both languages ---
const dicts = new Function(`${slice('    const DICTS = {', '\n    };')}\n}; return DICTS;`)();
const en = Object.keys(dicts.en);
const zh = Object.keys(dicts.zh);
assert(en.length > 100 && zh.length > 100, `both dictionaries are present (${en.length} / ${zh.length} strings)`);
const missing = [...en.filter((key) => !(key in dicts.zh)), ...zh.filter((key) => !(key in dicts.en))];
assert(missing.length === 0, `no string exists in one language only (missing: ${missing.join(', ') || 'none'})`);
for (const key of ['data.importTooLarge', 'data.importTruncated', 'data.exportTooLarge', 'tags.privateHint']) {
  assert(dicts.en[key] && dicts.zh[key], `${key} is translated in both languages`);
}

console.log('client guards test passed');
