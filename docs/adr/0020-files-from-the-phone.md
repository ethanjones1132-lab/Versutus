# 0020 — Browse, read and edit the agents' files from the phone

## Decision

Tools gains a Files view. It lists the workspace folders of each CLI environment (`workspacePolicy.roots`), browses them, shows text files with colouring, and edits and saves them. It reads and writes only inside those folders.

## Shape

- **Routes.** `GET /v1/files/roots`, `GET /v1/files/list?environmentId=&root=&path=`, `GET /v1/files/read?…`, `PUT /v1/files/write {environmentId, root, path, text, ifMatch}`. Refusals are JSON with a code: `outside_workspace`, `not_found`, `conflict`, `not_text`, `too_large`, `unknown_environment`.
- **Grant.** All four need `terminal:use`. A phone allowed a shell on this PC can already read and write these files, so this adds no power, and phones paired earlier keep working without pairing again.
- **Staying inside.** Every path is resolved with links followed and must still be inside the root's real path; absolute paths, drive letters, `..` and NUL are refused. A link that points outside is listed as such and never opened. A new file's folder must exist and be inside.
- **No blind overwrites.** A read returns an etag (a SHA-256 of the bytes). A save names the etag it edited; if the file changed in between (the agent wrote to it), nothing is written and the phone offers to reload. `ifMatch: null` creates a file and refuses one that exists. A save keeps the file's permission bits and lands atomically.
- **Limits.** Text up to 1 MB, UTF-8; binary or larger files are listed but not opened. Folders list their first 2,000 entries, folders first.

## Not yet

- Rename, delete, upload and download.
- Search across files.
- Watching a file for the agent's changes while it is open (the reload on conflict covers the risk).
