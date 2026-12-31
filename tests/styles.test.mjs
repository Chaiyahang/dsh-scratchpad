import { readFileSync } from 'node:fs';
import { assert } from './helpers.mjs';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');

// The panel stylesheet is one template literal inside the client factory.
const start = source.indexOf('const CSS = `');
const end = source.indexOf('`;', start);
if (start < 0 || end < 0) throw new Error('client.js stylesheet markers not found');
const css = source.slice(start + 'const CSS = `'.length, end);

/** The stylesheet as flat rules — { media, selectors, body } — one @media level deep. */
function parseRules(text) {
  const rules = [];
  let media = '';
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf('{', index);
    if (open < 0) break;
    const head = text.slice(index, open).trim();
    if (head.startsWith('@media')) {
      media = head;
      index = open + 1;
      continue;
    }
    let depth = 1;
    let cursor = open + 1;
    while (cursor < text.length && depth > 0) {
      if (text[cursor] === '{') depth += 1;
      else if (text[cursor] === '}') depth -= 1;
      cursor += 1;
    }
    rules.push({ media, selectors: head.split(',').map((part) => part.trim()), body: text.slice(open + 1, cursor - 1) });
    while (text[cursor] === ' ' || text[cursor] === '\n') cursor += 1;
    if (media !== '' && text[cursor] === '}') {
      media = '';
      cursor += 1;
    }
    index = cursor;
  }
  return rules;
}

/** The last top-level value given to a property for one exact selector. */
function declaration(rules, selector, property) {
  const pattern = new RegExp('(?:^|;)\\s*' + property + '\\s*:\\s*([^;]+)');
  let value;
  for (const rule of rules) {
    if (rule.media === '' && rule.selectors.includes(selector)) {
      const match = pattern.exec(rule.body);
      if (match) value = match[1].trim();
    }
  }
  return value;
}

const rules = parseRules(css);
assert(rules.length > 200 && rules.some((rule) => rule.media.includes('(hover:none)')), 'the stylesheet parses into rules, media blocks included');

// A custom property that references itself can never resolve, and every
// var(--dsh-sp-*) then silently falls back — the accent token shipped that way
// once, turning each accent border into plain text colour.
const defined = new Map();
for (const match of css.matchAll(/(--dsh-sp-[a-z-]+)\s*:\s*([^;{}]+)/g)) defined.set(match[1], match[2].trim());
const used = new Set([...css.matchAll(/var\((--dsh-sp-[a-z-]+)/g)].map((match) => match[1]));
assert(used.size >= 3, `the stylesheet uses its own tokens (${[...used].join(', ')})`);
for (const name of used) assert(defined.has(name), `token ${name} is defined`);
for (const [name, value] of defined) assert(!value.includes(`var(${name})`), `${name} does not reference itself`);
assert(defined.get('--dsh-sp-accent') === 'var(--dsw-alias-brand-primary)', 'the accent token follows the host brand token');
assert(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|light-dark\(/.test(css), 'the stylesheet uses host theme tokens instead of literal colours');

// A tag chip carries its rename and delete tools at rest like a note card
// carries its tools: dimmed, never hidden, so they can be found without hunting.
const full = /(?:^|;)\s*opacity:\s*1\s*(?:;|$)/;
const cardTools = Number(declaration(rules, '.dsh-sp__noteTools', 'opacity'));
for (const tool of ['.dsh-sp__tagDel', '.dsh-sp__tagRenameBtn']) {
  const rest = Number(declaration(rules, tool, 'opacity'));
  assert(rest > 0 && rest < 1, `${tool} is visible at rest and dimmed (${rest})`);
  assert(rest === cardTools, `${tool} rests at the card tools' opacity`);
  for (const state of [':hover', ':focus-within']) {
    const rule = rules.find((item) => item.media === '' && item.selectors.includes(`.dsh-sp__filterTag${state} ${tool}`));
    assert(rule && full.test(rule.body), `${tool} turns fully opaque on ${state}`);
  }
}
const touch = rules.find((item) => item.media.includes('(hover:none)')
  && item.selectors.includes('.dsh-sp__tagDel') && item.selectors.includes('.dsh-sp__tagRenameBtn'));
assert(touch && full.test(touch.body), 'touch devices show the tag chip tools in full');

console.log('styles test passed');
