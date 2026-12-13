import { mkdir, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// Web and desktop share one data directory. A file an upload or import has
// written but no note references yet used to sit in files/ protected by this
// process's memory alone — and the other host process's orphan sweep, which
// cannot see that memory, deleted it while the import still reported success.
// Uploads and imports now land in a staging folder and are moved into files/
// only under the notes lock, where a note or the pending list references them.
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const desktop = await createHarness(); // the owner of the directory; already running
const web = await createHarness(desktop.dir); // opened later on the same store
try {
  const store = join(desktop.dir, 'scratchpad');
  const filesDir = join(store, 'files');
  const stagingDir = join(store, 'staging');
  const IMPORT = '/api/scratchpad/import';
  const NOTES = '/api/scratchpad/notes';
  const FILES = '/api/scratchpad/files';
  /** Everything host `host` has queued — its sweep included — has run once a later mutation of its own answers. */
  const settle = (host) => host.request('POST', '/api/scratchpad/notes/delete', { json: { id: 'no-such-note' } });
  const sweep = async (host) => {
    for (const fire of host.watchdogs) fire();
    await settle(host);
  };

  // An upload is in files/ — and registered — by the time its response goes out.
  const upload = await web.request('POST', FILES, { query: { name: 'draft.png', type: 'image/png' }, bytes: Buffer.from('draft') });
  assert(upload.status === 200 && (await readdir(filesDir)).includes(upload.body.attachment.storedName), 'an upload has landed in files/ when it answers');
  assert(!(await readdir(stagingDir)).includes(upload.body.attachment.storedName), 'nothing of a finished upload stays in staging');
  if (process.platform !== 'win32') {
    assert(((await stat(stagingDir)).mode & 0o777) === 0o700, 'the staging folder is private to the user');
  }

  // Host A's hourly sweep runs while host B is still writing the files of its
  // import. Where the first file appears is checked outright — it decides
  // whether a sweep can see it — and the sweep is fired at that moment, so it
  // falls inside the import.
  const COUNT = 1200;
  const data = Buffer.alloc(512, 7).toString('base64');
  const backup = {
    format: 'dsh-scratchpad', version: 1,
    notes: [{
      id: 'staged-note', text: 'many files', tags: [],
      attachments: Array.from({ length: COUNT }, (_, index) => ({ name: `f${index}.bin`, type: 'application/octet-stream', data })),
    }],
  };
  const flying = desktop.request('POST', IMPORT, { json: { document: backup } });
  let firstSeen = null;
  for (let waited = 0; firstSeen === null && waited < 10000; waited += 1) {
    if ((await readdir(stagingDir).catch(() => [])).length > 0) firstSeen = 'staging';
    else if ((await readdir(filesDir)).length > 1) firstSeen = 'files'; // 1 = the upload above
    else await delay(1);
  }
  assert(firstSeen === 'staging', `a file an import is still writing sits in staging, not in files/, where a sweep would call it an orphan (first seen in: ${firstSeen})`);
  await sweep(web);
  const imported = await flying;
  await delay(200);
  const attachments = (await desktop.request('GET', NOTES)).body.notes.find((note) => note.id === 'staged-note').attachments;
  let missing = 0;
  for (const item of attachments) {
    if ((await web.request('GET', FILES, { query: { id: item.id } })).status === 404) missing += 1;
  }
  assert(imported.status === 200 && attachments.length === COUNT,
    `the import lands all ${COUNT} attachments while another host sweeps (status ${imported.status}, ${attachments.length} attachments)`);
  assert(missing === 0, `none of them is swept as an orphan by the other host (${missing} missing)`);
  assert((await readdir(stagingDir)).length === 0, 'nothing stays in staging once the import has landed');

  // A later sweep sees the landed files for what they are: referenced.
  await sweep(web);
  assert((await web.request('GET', FILES, { query: { id: attachments[0].id } })).status === 200, 'a sweep after the import keeps the files');

  // An import refused midway rolls its staged files back; one that died
  // leaves them for the sweep, which tells them from live ones by age.
  const spray = Array.from({ length: 5001 }, (_, index) => ({ name: `s${index}.bin`, type: 'application/octet-stream', data: 'QQ==' }));
  const refused = await desktop.request('POST', IMPORT, {
    json: { document: { format: 'dsh-scratchpad', version: 1, notes: [{ id: 'spray-note', text: 'many', attachments: spray }] } },
  });
  assert(refused.status === 413, 'an import with too many attachments is refused');
  assert((await readdir(stagingDir)).length === 0, 'a refused import leaves nothing in staging');

  await mkdir(stagingDir, { recursive: true });
  await writeFile(join(stagingDir, 'dead.bin'), Buffer.from('left by a crash'));
  const abandoned = new Date(Date.now() - 2 * 60 * 60 * 1000);
  await utimes(join(stagingDir, 'dead.bin'), abandoned, abandoned);
  await writeFile(join(stagingDir, 'live.bin'), Buffer.from('being written now'));
  await sweep(web);
  const left = (await readdir(stagingDir)).sort();
  assert(!left.includes('dead.bin') && left.includes('live.bin'), 'the sweep reclaims a staged file left by a dead upload and spares a fresh one');
  await rm(join(stagingDir, 'live.bin'), { force: true });

  console.log('import staging test passed');
} finally {
  await web.cleanup();
  await desktop.cleanup();
}
