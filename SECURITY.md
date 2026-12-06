# Security policy

## Reporting a vulnerability

Report privately through GitHub's [security advisory form](https://github.com/Chaiyahang/dsh-scratchpad/security/advisories/new) —
not in a public issue. Please include the plugin version (`package.json`), the host version
(`dsh --version`), what you expected, and what happened. A proof of concept helps.

You can expect an acknowledgement within a few days, and a fix released as a patch version.

## Supported versions

Only the latest published version receives fixes. The plugin ships as one file pair (`index.js` +
`client.js`); there are no long-lived branches.

## What the plugin protects, and how

Notes and attachments live in the DSH data directory (`~/.dsh/scratchpad/` by default): store files
are written `0600` and directories `0700`. Nothing leaves the machine — the plugin makes no network
requests. Older files are normalized to these modes on startup.

The panel talks to its host half over the host's authenticated fetch channel, which the host gates
with `isTrustedApiRequest` (loopback/bind host, same-origin, `sec-fetch-site: cross-site` refused),
so the plugin relies on that channel rather than doing its own CSRF handling.

Rendered note text never becomes HTML: notes go through React children only, links are limited to
`http(s)`, and attachment responses carry `X-Content-Type-Options: nosniff`. Only bitmap images and
PDFs are ever served inline (PDFs, because the browser's own viewer needs a plugin context); every
other type is served as `application/octet-stream` with `Content-Disposition: attachment` and a
sandbox CSP, so an uploaded or imported file cannot execute script in the app origin. JSON exports
are built in memory under a size budget so an oversized export is refused, not attempted.

`scratchpad_attach` refuses credential and key material (`.ssh`, `.aws`, `.gnupg`, `.env`, `*.pem`,
`*.key`, …) so the Agent cannot copy secrets into the store by accident, and it reads the file's size
from the open handle before reading any bytes.

## What it does not do

**Nothing is encrypted.** The store is a plain JSON document plus one file per attachment, readable by
anything that can read your user account's files. Full-disk encryption is your job.

**The `私密` / `private` tag is a guard against accidents, not a boundary.** It keeps such notes out of
every Agent tool that this plugin registers. It does not stop the Agent's own file tools from reading
the store file, and it does not stop another program. Treat it as "don't show this by default", not
"this is sealed".

**The Host's sandbox is not second-guessed.** If a deployment lets the Agent read arbitrary paths,
that is the host's decision; this plugin neither widens nor narrows it.

## Known limitations

Version history (`history.json`) is synchronized across processes on a best-effort basis (checked
against the file's inode/mtime/size before every write, under the notes lock); a crash in the middle
of a cross-process write can still lose the newest version. Attachment responses are cached privately
for a day and revalidated by content hash.
