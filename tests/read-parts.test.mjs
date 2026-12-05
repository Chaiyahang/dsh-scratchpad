import { createHarness, assert } from './helpers.mjs';

const harness = await createHarness();
try {
  // A pasted log can run to a million characters. The model must not receive
  // it as one tool result, so scratchpad_read hands it over in parts that say
  // where the next one starts.
  const READ = 20_000; // MAX_READ_CHARS in index.js
  const read = (id, args = {}) => harness.runTool('scratchpad_read', { id, ...args });
  const create = async (text) => {
    const output = await harness.runTool('scratchpad_create', { text });
    return /Created scratchpad note ([A-Za-z0-9-]+)/.exec(output)[1];
  };
  /** The note text of a read result: between the header and the first trailing notice. */
  const textOf = (output) => {
    const start = output.indexOf('\n\n') + 2;
    const end = output.indexOf('\n\n[', start);
    return output.slice(start, end < 0 ? undefined : end).replace(/^\n+/, '');
  };
  const nextOffset = (output) => Number(/with offset (\d+) for the next part/.exec(output)?.[1]);

  // A log arrives line by line and reassembles exactly.
  const line = '2026-12-05 INFO worker heartbeat ok\n';
  const log = line.repeat(1200);
  const logId = await create(log);
  const parts = [];
  let output = await read(logId);
  for (let count = 0; count < 10; count += 1) {
    const text = textOf(output);
    parts.push(text);
    const next = nextOffset(output);
    if (Number.isNaN(next)) break;
    assert(text.length > READ / 2 && text.length <= READ, `part ${count + 1} stays within the read budget (${text.length} characters)`);
    assert(text.endsWith('\n'), `part ${count + 1} ends on a line boundary`);
    assert(output.includes(`Part of a ${log.length}-character note`), `part ${count + 1} says the note continues`);
    output = await read(logId, { offset: next });
  }
  assert(parts.length === 3, `a ${log.length}-character log takes ${parts.length} parts`);
  assert(parts.join('') === log, 'the parts reassemble into the whole note');
  assert(output.includes('End of the note: characters 39960–43200 of 43200.'), 'the last part says the note ends there');

  // A short note still comes whole, with nothing after it.
  const shortId = await create('just a short note');
  const short = await read(shortId);
  assert(textOf(short) === 'just a short note', 'a short note reads whole');
  assert(!short.includes('Part of a') && !short.includes('End of the note'), 'a whole note carries no part notice');

  // An offset past the end is answered, not an error.
  const beyond = await read(shortId, { offset: 99999 });
  assert(beyond.includes('no text at character 99999: the note has 17 characters'), 'an offset past the end reports the note length');

  // A surrogate pair straddling the cut is never split in half.
  const emoji = '😀';
  const paired = 'a'.repeat(READ - 1) + emoji + 'b'.repeat(50);
  const pairedId = await create(paired);
  const pairedFirst = await read(pairedId);
  assert(textOf(pairedFirst) === 'a'.repeat(READ - 1), 'the cut steps back in front of a surrogate pair');
  assert(nextOffset(pairedFirst) === READ - 1, 'the next part starts at the pair');
  const pairedLast = await read(pairedId, { offset: nextOffset(pairedFirst) });
  assert(textOf(pairedLast) === emoji + 'b'.repeat(50), 'the next part begins with the whole pair');
  // An offset typed into the middle of the pair still yields the whole pair.
  const insidePair = await read(pairedId, { offset: READ });
  assert(textOf(insidePair) === emoji + 'b'.repeat(50), 'an offset inside a surrogate pair rounds back to the pair');
  // Both safeguards at once: the part starts inside one pair and its cut lands on another.
  const doubled = 'p'.repeat(100) + emoji + 'q'.repeat(READ - 3) + emoji + 'r'.repeat(100);
  const doubledId = await create(doubled);
  const doubledPart = await read(doubledId, { offset: 101 });
  assert(textOf(doubledPart) === emoji + 'q'.repeat(READ - 3), 'a part that begins and ends at a pair keeps both whole');
  assert(textOf(await read(doubledId, { offset: nextOffset(doubledPart) })) === emoji + 'r'.repeat(100),
    'the part after that begins with the whole pair');

  // One line longer than the budget has no line break to cut at: the cut is exact.
  const singleLine = await create('x'.repeat(READ * 2));
  const lineFirst = await read(singleLine);
  assert(textOf(lineFirst).length === READ && nextOffset(lineFirst) === READ, 'a very long line is cut at the budget');
  const lineLast = await read(singleLine, { offset: READ });
  assert(textOf(lineLast).length === READ && lineLast.includes('End of the note'), 'the rest of the long line follows');

  console.log('read parts test passed');
} finally {
  await harness.cleanup();
}
