import { mkdir, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { clearInterval, setInterval } from 'node:timers';
import { createHarness, assert } from './helpers.mjs';

// "Delete forever" is not erasing on its own: emptying the trash snapshots the
// notes first, and notes.json.bak keeps the generation before the last write.
// "Clear all backups" is the way out, so it has to take both — and nothing
// that is not a backup: the live notes, the recovery copy itself, and the
// archived bytes of a store file that failed to parse.
const harness = await createHarness();
try {
  const SNAPSHOTS = '/api/scratchpad/snapshots';
  const DELETE = '/api/scratchpad/notes/delete';
  const base = join(harness.dir, 'scratchpad');
  const notesFile = join(base, 'notes.json');
  const backupFile = join(base, 'notes.json.bak');
  const snapshotsDir = join(base, 'snapshots');
  const marker = 'deleted for good, and meant to stay gone';
  const first = Buffer.from('bytes of the first deleted attachment');
  const second = Buffer.from('bytes of the second deleted attachment');

  const upload = async (name, bytes) => (await harness.request('POST', '/api/scratchpad/files', {
    bytes, query: { name, type: 'text/plain' },
  })).body.attachment;
  const save = (id, text, attachments = []) => harness.request('POST', '/api/scratchpad/notes', {
    json: { note: { id, text, createdAt: 1, updatedAt: 2, attachments } },
  });
  const count = async () => (await harness.request('GET', SNAPSHOTS)).body.count;
  const purge = () => harness.request('POST', SNAPSHOTS, { json: { confirm: true } });

  /** Every regular file under the data directory. */
  const walk = async (dir) => {
    const files = [];
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) files.push(...await walk(path));
      else if (entry.isFile()) files.push(path);
    }
    return files;
  };
  /** Where the deleted notes' text or attachment bytes can still be read. */
  const copiesLeft = async () => {
    const hits = [];
    for (const path of await walk(base)) {
      const content = await readFile(path).catch(() => null);
      if (content && (content.includes(marker) || content.equals(first) || content.equals(second))) {
        hits.push(path.slice(base.length + 1));
      }
    }
    return hits;
  };

  // Two notes with an attachment each, emptied from the trash together.
  await save('gone-1', `first note: ${marker}`, [await upload('one.txt', first)]);
  await save('gone-2', `second note: ${marker}`, [await upload('two.txt', second)]);
  await save('kept', 'a note that stays');
  for (const id of ['gone-1', 'gone-2']) {
    const trashed = await harness.request('POST', DELETE, { json: { id } });
    assert(trashed.status === 200, `${id} moved to the trash`);
  }
  const emptied = await harness.request('POST', DELETE, { json: { emptyTrash: true } });
  assert(emptied.status === 200, 'trash emptied');

  // What the user is up against, said first: the store forgot the notes, the
  // backups did not.
  const before = await copiesLeft();
  assert(before.includes('notes.json.bak'), 'before the purge the rotated backup still holds a deleted note');
  assert(before.some((path) => path.startsWith('snapshots/')), 'and so does the snapshot taken before the trash was emptied');
  assert(!before.includes('notes.json') && !before.some((path) => path.startsWith('files/')), 'while the store and its files no longer do');

  const listed = await count();
  assert(listed === (await readdir(snapshotsDir)).length && listed >= 2, `GET reports how many snapshots exist (${listed})`);
  const bare = await harness.request('POST', SNAPSHOTS);
  assert(bare.status === 400, 'a POST without a body is refused');
  const unconfirmed = await harness.request('POST', SNAPSHOTS, { json: {} });
  assert(unconfirmed.status === 400 && unconfirmed.body?.ok === false, 'and so is one that does not say confirm');
  assert((await harness.request('PUT', SNAPSHOTS)).status === 404, 'no other method is served');
  assert(await count() === listed && (await copiesLeft()).length === before.length, 'nothing was removed for any of them');

  const revision = (await harness.request('GET', '/api/scratchpad/notes')).body.revision;
  const cleared = await purge();
  assert(cleared.status === 200 && cleared.body?.ok === true && cleared.body.removed === listed,
    'the purge removes every snapshot and says how many');

  assert(!(await stat(snapshotsDir).then(() => true, () => false)), 'the snapshots folder is gone');
  const left = await copiesLeft();
  if (left.length > 0) throw new Error(`still readable after the purge: ${JSON.stringify(left)}`);
  assert(true, 'the deleted notes can no longer be read anywhere under the data directory');

  // The recovery copy is kept, holding the live document. As a copy of its
  // own: linked to the live file it would be the same inode, and anything
  // that corrupted the store in place would take the backup with it.
  const [live, backup, liveStats, backupStats] = await Promise.all([
    readFile(notesFile), readFile(backupFile), stat(notesFile), stat(backupFile),
  ]);
  assert(backup.equals(live), 'the recovery copy is still there, now holding the live document');
  assert(liveStats.ino !== backupStats.ino, 'as a copy of its own, not a second name for the same file');
  assert((backupStats.mode & 0o777) === 0o600, 'written with the store\'s file mode');
  const after = (await harness.request('GET', '/api/scratchpad/notes')).body;
  assert(after.revision === revision && after.notes.some((note) => note.id === 'kept'),
    'the notes and their revision are untouched');
  assert(harness.warnings.length === 0, `without a warning (got ${harness.warnings.join(' | ')})`);

  const again = await purge();
  assert(again.status === 200 && again.body.removed === 0 && await count() === 0,
    'purging again is a no-op that removes nothing');

  // The same for one note deleted from the trash view, where no snapshot is
  // taken at all: the rotated backup alone kept it.
  await save('gone-3', `third note: ${marker}`);
  await harness.request('POST', DELETE, { json: { id: 'gone-3' } });
  const forever = await harness.request('POST', DELETE, { json: { id: 'gone-3', permanent: true } });
  assert(forever.status === 200, 'third note deleted forever');
  assert(JSON.stringify(await copiesLeft()) === '["notes.json.bak"]',
    'a single "delete forever" leaves nothing behind but the rotated backup');
  await purge();
  assert(JSON.stringify(await copiesLeft()) === '[]', 'which the purge replaces');

  // "All" means all: something dropped into the snapshots folder counts too.
  // A store archived because it failed to parse is not a backup — it may be
  // the only copy of the notes — and stays.
  await mkdir(join(snapshotsDir, 'dropped-in-by-hand', 'files'), { recursive: true });
  await writeFile(join(snapshotsDir, 'dropped-in-by-hand', 'notes.json'), 'not a snapshot');
  const archived = join(base, 'notes.json.corrupt-2026-01-01T00-00-00-000Z');
  await writeFile(archived, 'bytes of a store file that failed to parse');
  assert(await count() === 1, 'whatever sits in the snapshots folder counts as one to remove');
  const swept = await purge();
  assert(swept.body.removed === 1 && !(await readdir(snapshotsDir).catch(() => null)), 'and goes with the rest');
  assert(await readFile(archived, 'utf8') === 'bytes of a store file that failed to parse',
    'an archived unreadable store is not a backup and stays');

  // Backups are not switched off by it: the next sweep takes today's snapshot
  // again, of the store as it is now.
  harness.watchdogs[0]();
  await new Promise((resolve) => setTimeout(resolve, 150));
  const today = new Date().toISOString().slice(0, 10);
  const names = (await readdir(snapshotsDir)).filter((name) => name.startsWith(today));
  assert(names.length === 1, 'the next sweep takes today\'s snapshot again');
  const snapshotted = await readFile(join(snapshotsDir, names[0], 'notes.json'), 'utf8');
  assert(!snapshotted.includes(marker) && snapshotted.includes('"kept"'), 'holding the store as it is now, without the deleted notes');

  // Which is why the order matters, as the docs say: a note left in the trash
  // is still part of the store, so the next snapshot has it again.
  await save('still-trashed', 'deleted, but waiting in the trash');
  await harness.request('POST', DELETE, { json: { id: 'still-trashed' } });
  await purge();
  harness.watchdogs[0]();
  await new Promise((resolve) => setTimeout(resolve, 150));
  const redone = (await readdir(snapshotsDir)).filter((name) => name.startsWith(today));
  assert(redone.length === 1
    && (await readFile(join(snapshotsDir, redone[0], 'notes.json'), 'utf8')).includes('still-trashed'),
    'a note still in the trash is in the next snapshot again — empty the trash first, then clear');

  // A build that was cut short — a crash, a kill — leaves its scratch folder
  // behind. It is no snapshot: the sweep reclaims it once it is stale, keeps
  // one that may still be building, and never takes it for today's.
  const exists = (path) => stat(path).then(() => true, () => false);
  const stale = join(snapshotsDir, '.building-1-stale');
  const fresh = join(snapshotsDir, '.building-2-fresh', 'files');
  await mkdir(stale, { recursive: true });
  await mkdir(fresh, { recursive: true });
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  await utimes(stale, twoHoursAgo, twoHoursAgo);
  harness.watchdogs[0]();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert(!(await exists(stale)) && await exists(fresh),
    'the sweep reclaims a scratch folder that is stale, and keeps one that may still be building');
  assert((await readdir(snapshotsDir)).filter((name) => name.startsWith(today)).length === 1,
    'and the same day still adds no snapshot');

  await purge();
  assert(await count() === 0, 'clearing the backups takes a build sitting there with them');
  await mkdir(fresh, { recursive: true });
  harness.watchdogs[0]();
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert((await readdir(snapshotsDir)).filter((name) => name.startsWith(today)).length === 1 && await exists(fresh),
    'a scratch folder does not pass for today\'s snapshot: the sweep still takes one');

  // The refreshed backup is a real one: a store file corrupted in place —
  // which a linked backup would have shared — still recovers, losing nothing.
  await writeFile(notesFile, '{ torn write');
  harness.reload();
  const recovered = await harness.request('GET', '/api/scratchpad/notes');
  assert(recovered.status === 200 && recovered.body.notes.some((note) => note.id === 'kept'),
    'a store corrupted in place recovers from the backup');
  assert(harness.warnings.some((line) => line.includes('recovered from notes.json.bak')), 'and the Host says so');

  // Racing the other host process. Web and desktop share the data directory,
  // so one may be building a snapshot — an import with hundreds of
  // attachments forces one — at the moment the other clears the backups.
  // The purge holds the notes lock and the build takes it to move into
  // place: a build caught in flight is cut short and says so, and no
  // half-built folder is left behind under a date. (The build used to vanish
  // without a word: its links failing into a deleted folder read as missing
  // attachments, and the import went ahead with no snapshot at all.)
  const other = await createHarness(harness.dir);
  try {
    const complete = async (folder) => {
      const document = JSON.parse(await readFile(join(folder, 'notes.json'), 'utf8'));
      const names = new Set(await readdir(join(folder, 'files')));
      return document.notes.every((note) => note.attachments.every((attachment) => names.has(attachment.storedName)));
    };
    let caught = 0;
    let cutShort = 0;
    for (let round = 1; round <= 6; round += 1) {
      const document = {
        format: 'dsh-scratchpad', version: 1,
        notes: [{
          id: `racy-${round}`, text: `round ${round}`, createdAt: 1, updatedAt: 1,
          attachments: Array.from({ length: 300 }, (_, index) => ({
            name: `f${index}.txt`, type: 'text/plain', data: Buffer.from(`round ${round}, file ${index}`).toString('base64'),
          })),
        }],
      };
      const warningsBefore = harness.warnings.length;
      // The purge goes out the moment the build has begun — its scratch
      // folder has appeared — or not at all, when the build is over too fast
      // to see (a store with nothing to link yet).
      let stop = null;
      const begun = new Promise((resolve) => {
        const timer = setInterval(() => {
          readdir(snapshotsDir).then((names) => {
            if (!names.some((name) => name.startsWith('.building-'))) return;
            clearInterval(timer);
            resolve(true);
          }).catch(() => {});
        }, 1);
        stop = () => { clearInterval(timer); resolve(false); };
      });
      const importing = harness.request('POST', '/api/scratchpad/import', { json: { document } })
        .then((result) => { stop(); return result; });
      const seen = await begun;
      const purging = seen ? other.request('POST', SNAPSHOTS, { json: { confirm: true } }) : Promise.resolve(null);
      const [imported, purged] = await Promise.all([importing, purging]);
      if (imported.status !== 200 || (seen && purged.status !== 200)) {
        throw new Error(`round ${round}: import ${imported.status}, purge ${seen ? purged.status : 'not sent'} `
          + `(${(purged?.body?.error?.message ?? '')})`);
      }
      if (seen) caught += 1;
      if (harness.warnings.slice(warningsBefore).some((line) => line.includes('pre-change snapshot failed'))) cutShort += 1;
      const left = await readdir(snapshotsDir).catch(() => []);
      const torn = [];
      for (const name of left) {
        if (name.startsWith('.')) torn.push(name);
        else if (!(await complete(join(snapshotsDir, name)))) torn.push(name + ' (incomplete)');
      }
      if (torn.length > 0) throw new Error(`round ${round}: left behind: ${torn.join(', ')}`);
    }
    assert(caught >= 4, `the purge caught a build in flight in ${caught} of 6 rounds`);
    assert(cutShort >= 1, `and cut it short with a warning in ${cutShort} of them, leaving nothing half-built`);
    assert(await count() === 0, 'and no snapshot survives the last purge');
  } finally {
    await other.cleanup();
  }

  // The move into place is a directory rename, the first in this plugin.
  // Windows refuses one while a file inside is held open (an antivirus scan,
  // usually) and the refusal passes by itself, so it is retried; nothing
  // else is. No Windows machine is at hand, so the logic runs against
  // stand-ins for the three calls it makes.
  {
    const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
    const start = source.indexOf('  async function publishSnapshot(scratch, dir) {');
    const end = source.indexOf('\n  }\n', start) + '\n  }'.length;
    assert(start > 0 && end > start, 'the move is its own function, where this test slices it');
    let outcomes = [];
    let taken = false;
    let attempts = 0;
    const waits = [];
    const publishSnapshot = new Function('rename', 'stat', 'delay', 'SNAPSHOT_RENAME_TRIES', 'SNAPSHOT_RENAME_DELAY_MS',
      `${source.slice(start, end)}\n  return publishSnapshot;`)(
      async () => {
        attempts += 1;
        const outcome = outcomes[Math.min(attempts, outcomes.length) - 1];
        if (outcome !== null) throw Object.assign(new Error('refused'), { code: outcome });
      },
      async () => { if (!taken) throw Object.assign(new Error('none'), { code: 'ENOENT' }); return {}; },
      async (ms) => { waits.push(ms); },
      4,
      50,
    );
    const move = async (script, targetExists = false) => {
      outcomes = script;
      taken = targetExists;
      attempts = 0;
      waits.length = 0;
      let result;
      try {
        result = await publishSnapshot('scratch', 'dated');
      } catch (error) {
        result = `threw ${error.code}`;
      }
      return JSON.stringify([result, attempts, waits.join()]);
    };
    assert(await move(['EPERM', 'EBUSY', null]) === JSON.stringify([true, 3, '50,100']),
      'a refused move is tried again after growing waits, until it passes');
    assert(await move(['EPERM']) === JSON.stringify(['threw EPERM', 5, '50,100,150,200']),
      'a refusal that does not pass is reported after four retries');
    assert(await move(['ENOENT']) === JSON.stringify(['threw ENOENT', 1, '']), 'anything but a refusal is reported at once');
    assert(await move(['ENOTEMPTY'], true) === JSON.stringify([false, 1, '']),
      'a name that is already taken means the other host process got there first');
  }

  console.log('backups test passed');
} finally {
  await harness.cleanup();
}
