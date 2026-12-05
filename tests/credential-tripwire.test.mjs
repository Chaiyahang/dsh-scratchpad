import { readFileSync } from 'node:fs';
import { assert } from './helpers.mjs';

// scratchpad_attach refuses credential and key stores. The check is name-based
// and lives in index.js as a private helper, so it is exercised here from the
// source, against both halves of its contract: what it must stop, and the
// lookalikes it must let through.
const source = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
const start = source.indexOf('const CREDENTIAL_DIRS = new Set([');
const end = source.indexOf('function readNote(input)', start);
if (start < 0 || end < 0) throw new Error('index.js tripwire markers not found');
const credentialRefusal = new Function(`${source.slice(start, end)}\nreturn credentialRefusal;`)();

const refused = [
  '.env', '.env.local', '.env.production', 'deploy/.env.staging', '.envrc',
  '.netrc', '_netrc', '.npmrc', '.git-credentials', '.htpasswd', '.pgpass', '.boto',
  'credentials', 'config/credentials.json', 'logins.json', 'key4.db', 'Login Data', 'Login Data For Account',
  'gcp/service-account-prod.json', 'vault/secrets.yaml', 'secrets.json',
  '.ssh/id_rsa', 'id_ed25519', 'id_ecdsa_sk',
  'certs/server.pem', 'tls/server.key', 'cert.p12', 'a.pfx', 'a.jks', 'a.keystore', 'db.kdbx',
  '.aws/anything.txt', '.gnupg/x', '.kube/config', 'Library/Keychains/login.keychain-db',
  'AppData/Microsoft/Credentials/abc', 'AppData/Microsoft/Protect/abc', '.password-store/x', '.bitcoin/wallet.dat',
];
const allowed = [
  '.env.example', '.env.sample', '.env.template', 'id_rsa.pub', 'id_ed25519.pub',
  'src/credentials.ts', 'src/credentialsService.js', 'secrets.md', 'secret.ts',
  'notes.txt', 'report.pdf', 'shot.png', 'keynote.md', 'monorepo.keynote', 'terraform.tfstate', 'tokenize.py',
  'Certificates/cert.csr', 'certs/server.csr', 'my.keychain-notes.txt', 'environment.md',
];
for (const name of refused) {
  assert(credentialRefusal(`/Users/u/project/${name}`) !== null, `refused: ${name}`);
}
for (const name of allowed) {
  assert(credentialRefusal(`/Users/u/project/${name}`) === null, `allowed: ${name}`);
}
assert(credentialRefusal('C:\\Users\\u\\.ssh\\id_rsa') !== null, 'Windows separators are honoured');
assert(credentialRefusal('C:\\Users\\u\\AppData\\Microsoft\\Credentials\\abc') !== null, 'the Windows credential vault is refused');
assert(credentialRefusal('C:\\Users\\u\\AppData\\Microsoft\\Windows\\abc') === null, 'a sibling Windows folder is not');

console.log('credential tripwire test passed');
