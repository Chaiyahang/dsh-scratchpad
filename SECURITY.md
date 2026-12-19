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
sandbox CSP, so an uploaded or imported file cannot execute script in the app origin. The panel's
text-attachment preview fetches those bytes and renders them as React text children inside `<pre>`,
never as HTML. JSON exports
are built in memory under a size budget so an oversized export is refused, not attempted.

`scratchpad_attach` refuses credential and key material (`.ssh`, `.aws`, `.gnupg`, `.env`, `*.pem`,
`*.key`, …) so the Agent cannot copy secrets into the store by accident, and it reads the file's size
from the open handle before reading any bytes.

Uploads and imports are written to a `staging/` folder first and moved into `files/` only under the
notes lock, once a note or the pending-upload list references them. A file nothing references yet is
never visible to the orphan sweep — not to the sweep another host process runs (web and desktop may
share the data directory), which cannot see this process's memory. A backup meets the caps where it
enters: a note over the text limit is skipped and counted, an import with more than 5000 attachments is
refused whole, and a time no `Date` can represent is replaced rather than stored.

Attachment names and types are kept on one line whatever they arrive with. The Agent tools quote them,
and a line break inside one used to be able to pass for a line of the tool's own.

The panel's own parsers — rich-text paste and Markdown preview — scan linearly. A page can put anything
on the clipboard, and a few hundred KB of unterminated tags used to freeze the panel for minutes.

## What it does not do

**Nothing is encrypted.** The store is a plain JSON document plus one file per attachment, readable by
anything that can read your user account's files. Full-disk encryption is your job.

**The `私密` / `private` tag is a guard against accidents, not a boundary.** It keeps such notes out of
every Agent tool that this plugin registers. It does not stop the Agent's own file tools from reading
the store file, and it does not stop another program. Treat it as "don't show this by default", not
"this is sealed". In the panel the tag comes off one note at a time, by the Private button on that
note: its filter chip carries no rename or delete tool, and Backspace in the tag box steps over it.

**Deleting is not erasing — until the backups are cleared.** "Delete forever" and "Empty trash" take a
note out of the store, and the panel says what remains: the snapshots taken before (`snapshots/`, up
to seven, plus the forced ones before an import or an empty-trash) still hold the note's text and,
through hard links, its attachments, and `notes.json.bak` holds one more generation. Snapshots rotate
by count, not by age, so they stay until seven newer ones exist.

To be rid of a note for good, use **Clear all backups** in the panel's ⋯ menu. It asks first, saying
how many snapshots it will remove, and cannot be undone. It removes everything under `snapshots/` and
replaces `notes.json.bak` with a copy of the live document, so the recovery copy stays while what it
held goes; the notes themselves are not touched. The copy is a file of its own rather than a hard
link, because a linked backup is the same file as the store — corrupting one in place would take
both. What it leaves alone, by design: `*.corrupt-*` archives (the bytes of a store file that failed
to parse — they may be the only copy of the notes), the version history of the notes that remain
(that of a deleted note is already gone), and the browser's private attachment cache (it expires
within a day). Backups are not switched off by it: the next hourly sweep takes today's snapshot
again, so a note still sitting in the trash is back in the snapshots — empty the trash first, then
clear. A snapshot is built under a scratch name and moved under its dated name only once it is
complete, under the notes lock, so a build the purge catches in flight leaves no half-built folder
behind that passes for a snapshot: it fails with a warning, and the next sweep takes a fresh one.

**The panel keeps an unsaved-draft copy in the browser.** While a note is being edited its text is
written to the app origin's `localStorage` (the `dsh-scratchpad-panel:draft` key), so a closed tab
loses nothing. The copy is cleared once the save lands and stays while a save fails. This applies to
private notes as well, and it lies outside the data directory described above.

**The Host's sandbox is not second-guessed.** If a deployment lets the Agent read arbitrary paths,
that is the host's decision; this plugin neither widens nor narrows it.

## Known limitations

Version history (`history.json`) is synchronized across processes on a best-effort basis (checked
against the file's inode/mtime/size before every write, under the notes lock); a crash in the middle
of a cross-process write can still lose the newest version. Attachment responses are cached privately
for a day and revalidated by content hash.

A lock left behind by a crashed host is broken once it is fifteen seconds old. Breaking it is
serialized through a second lock file (`notes.json.lock.break`), so two waiters cannot both break the
same lock — but a holder that genuinely takes longer than fifteen seconds is still treated as crashed.
