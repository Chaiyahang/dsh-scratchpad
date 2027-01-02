import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHarness, assert } from './helpers.mjs';

// A symlink with an innocent name must not bypass the credential tripwire.
const harness = await createHarness();
try {
  const created = await harness.runToolRaw('scratchpad_create', { text: 'target note' });
  const secretDir = join(harness.dir, 'secrets');
  await mkdir(secretDir, { recursive: true });
  const secret = join(secretDir, '.env');
  await writeFile(secret, 'TOKEN=super-secret\n', 'utf8');
  const link = join(harness.dir, 'innocent-notes.txt');
  await symlink(secret, link);
  const refused = await harness.runToolRaw('scratchpad_attach', { id: created.id, path: link }).catch((error) => error);
  assert(refused instanceof Error && /credential|key store/i.test(refused.message), 'a symlink to a credential file is refused');
  const read = await harness.runToolRaw('scratchpad_read', { id: created.id });
  assert(read.attachments.length === 0, 'the secret file is not attached to the note');
  console.log('attach symlink test passed');
} finally {
  await harness.cleanup();
}
