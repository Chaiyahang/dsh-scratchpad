import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile, stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { createHarness, assert } from './helpers.mjs';

const harness = await createHarness();
// Scratch files live outside the harness's data directory, so they need their own cleanup.
const work = await mkdtemp(join(tmpdir(), 'dsh-sp-attach-'));
try {
  await harness.runTool('scratchpad_create', { text: '记下这张截图' });
  const listed = await harness.runTool('scratchpad_list', {});
  const id = /\[([^\]]+)\]/.exec(listed)?.[1];
  assert(Boolean(id), 'scratchpad_create + list yields a note id');

  const png = join(work, 'shot.png');
  await writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const out = await harness.runTool('scratchpad_attach', { id, path: png });
  assert(out.includes('Attached shot.png'), 'attach reports success with the file name');
  assert(out.includes('(image, 8 bytes)'), 'an image extension attaches as an image kind');
  assert(out.includes(' from ' + png + ' to scratchpad note '), 'the receipt names the absolute source path');

  // The copy lives in the store; the original stays put.
  const files = await readdir(join(harness.dir, 'scratchpad', 'files'));
  assert(files.length === 1 && files[0].endsWith('.png'), 'the attachment file lands in the store');
  const original = await stat(png);
  assert(original.size === 8, 'the original file is untouched');
  if (process.platform !== 'win32') {
    const copy = await stat(join(harness.dir, 'scratchpad', 'files', files[0]));
    assert((copy.mode & 0o777) === 0o600, 'the stored copy is private to the user');
  }

  // Custom display name; unknown extension stays a plain file kind. The real
  // file name rides along, so a custom name never hides where it came from.
  const doc = join(work, 'report.blob');
  await writeFile(doc, 'hello');
  const out2 = await harness.runTool('scratchpad_attach', { id, path: doc, name: '季度报表' });
  assert(out2.includes('Attached 季度报表'), 'a custom display name is honored');
  assert(out2.includes('季度报表 · report.blob'), 'the real file name is kept after a custom display name');
  assert(out2.includes('(file, 5 bytes)'), 'an unknown extension attaches as a plain file');

  const notes = (await harness.request('GET', '/api/scratchpad/notes')).body.notes;
  assert(notes[0].attachments.length === 2, 'both attachments ride on the note');
  assert(notes[0].attachments[0].type === 'image/png', 'the image attachment carries its mime type');
  assert(notes[0].source === 'agent', 'attaching keeps the authorship flag (text untouched)');

  // Failure paths.
  const missing = await harness.runTool('scratchpad_attach', { id, path: join(work, 'nope.txt') }).catch((error) => error);
  assert(missing instanceof Error && String(missing.message).includes('could not read'), 'a missing file errors clearly');
  const gone = await harness.runTool('scratchpad_attach', { id: 'no-such-note', path: doc });
  assert(gone.includes('No scratchpad note'), 'an unknown note id reports cleanly');
  const empty = join(work, 'empty.txt');
  await writeFile(empty, '');
  const emptyOut = await harness.runTool('scratchpad_attach', { id, path: empty }).catch((error) => error);
  assert(emptyOut instanceof Error && String(emptyOut.message).includes('empty'), 'an empty file is rejected');

  const huge = join(work, 'huge.bin');
  await writeFile(huge, Buffer.alloc(25 * 1024 * 1024 + 1, 1));
  const hugeOut = await harness.runTool('scratchpad_attach', { id, path: huge }).catch((error) => error);
  assert(hugeOut instanceof Error && String(hugeOut.message).includes('25 MB'), 'over 25 MB is rejected');

  // The size comes from the open handle before anything is buffered, and
  // anything without a finite size is refused outright: /dev/zero has no end
  // to read to, and a FIFO would park a thread waiting for a writer.
  const attempt = (path, extra = {}) => harness.runTool('scratchpad_attach', { id, path, ...extra }).catch((error) => error);
  const relative = await attempt('shot.png');
  assert(relative instanceof Error && String(relative.message).includes('absolute'), 'a relative path is refused');
  const folder = await attempt(work);
  assert(folder instanceof Error && String(folder.message).includes('regular file'), 'a directory is refused as not a regular file');
  if (process.platform !== 'win32') {
    const device = await attempt('/dev/null');
    assert(device instanceof Error && String(device.message).includes('regular file'), 'a device is refused before it is read');
    const fifo = join(work, 'pipe');
    await promisify(execFile)('mkfifo', [fifo]);
    const pipe = await Promise.race([attempt(fifo), new Promise((resolve) => setTimeout(() => resolve('still waiting'), 5000))]);
    assert(pipe instanceof Error && String(pipe.message).includes('regular file'), 'a FIFO is refused without waiting for a writer');
  }

  // Credential and key stores are a tripwire: the Agent cannot copy them in,
  // whatever display name it offers.
  for (const secret of ['.ssh/id_ed25519', 'deploy/.env', 'deploy/.env.production', 'certs/server.pem', 'gcp/service-account-prod.json', 'vault/secrets.yaml']) {
    const file = join(work, secret);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, 'x');
    const refused = await attempt(file, { name: 'meeting-notes.txt' });
    assert(refused instanceof Error && String(refused.message).includes('credential'), `a credential store is refused: ${secret}`);
  }
  // Templates carry no secret and still attach.
  await mkdir(join(work, 'config'), { recursive: true });
  await writeFile(join(work, 'config', '.env.example'), 'A=1');
  const template = await attempt(join(work, 'config', '.env.example'));
  assert(typeof template === 'string' && template.includes('Attached .env.example'), 'an .env template is not mistaken for a secret');

  // Tools expose the metadata newer registries understand.
  const attach = harness.tools.find((tool) => tool.name === 'scratchpad_attach');
  assert(attach && attach.timeoutMs === 10000, 'attach carries a timeoutMs cap');
  const reader = harness.tools.find((tool) => tool.name === 'scratchpad_read');
  assert(typeof reader?.isConcurrencySafe === 'function' && reader.isConcurrencySafe({}) === true,
    'read tools carry an isConcurrencySafe marker');
  const writer = harness.tools.find((tool) => tool.name === 'scratchpad_update');
  assert(writer && writer.isConcurrencySafe === undefined, 'write tools stay exclusive');

  console.log('attach tool test passed');
} finally {
  await harness.cleanup();
  await rm(work, { recursive: true, force: true }).catch(() => {});
}
