import { createHash, randomUUID } from 'node:crypto';
import { link, rm, writeFile, lstat, open, readdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { writeFileAtomic } from './atomic-file.mjs';

/**
 * Browse, read and edit files in the agents' folders, from the phone.
 *
 * Only inside the folders the operator gave an environment as its workspace
 * roots (`workspacePolicy.roots`), and nowhere a path or a link could lead out
 * of them: every path is resolved, links included, and must still be inside
 * the root. Files are read as UTF-8 text up to 1 MB; anything else is listed
 * but not opened, except that a picture can be asked for by name (a reply in
 * chat that shows one). A save names the version it edited (`ifMatch`), so a file
 * the agent changed meanwhile is never overwritten blind.
 *
 * Routes in server.mjs ask for the `terminal:use` grant: a phone allowed a
 * shell on this PC can already read and write these files, so this adds no
 * power, and phones paired before this existed keep working.
 */

export const MAX_TEXT_BYTES = 1024 * 1024;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_ENTRIES = 2000;
/** A photo or file sent from the phone. */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const SNIFF_BYTES = 8192;
// Errors that mean this volume cannot create hard links (FAT/exFAT, SMB
// shares, restricted containers), rather than a collision on the target.
const NO_HARDLINK_CODES = new Set(['EPERM', 'EOPNOTSUPP', 'ENOTSUP', 'ENOSYS', 'EXDEV', 'EACCES']);
const conflict = () => new FilesError('conflict', 'A file with that name already exists.', 409);

export class FilesError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** The last part of what the phone called it, made into a name Windows will take. */
export function safeFileName(input) {
  let name = String(input ?? '').split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/[. ]+$/, '').trim();
  if (name.length > 120) {
    const ext = extname(name).slice(0, 20);
    name = name.slice(0, 120 - ext.length) + ext;
  }
  if (!name) return 'file';
  return DEVICE_NAME.test(name) ? '_' + name : name;
}

const notFound = (what = 'That file or folder') => new FilesError('not_found', `${what} does not exist.`, 404);
const outside = () => new FilesError('outside_workspace', 'That path is outside the agent’s folders.', 403);

function etagOf(bytes) {
  return createHash('sha256').update(bytes).digest('base64url').slice(0, 22);
}

function isInside(root, target) {
  const rel = relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.split(sep).includes('..'));
}

/** The picture type the bytes themselves say they are; the file's name is not believed. */
function imageMime(bytes) {
  const starts = (text, at = 0) => bytes.subarray(at, at + text.length).equals(Buffer.from(text, 'latin1'));
  if (starts('\x89PNG\r\n\x1a\n')) return 'image/png';
  if (starts('\xff\xd8\xff')) return 'image/jpeg';
  if (starts('GIF87a') || starts('GIF89a')) return 'image/gif';
  if (starts('RIFF') && starts('WEBP', 8)) return 'image/webp';
  return null;
}

function looksBinary(bytes) {
  if (bytes.subarray(0, SNIFF_BYTES).includes(0)) return true;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return false;
  } catch {
    return true;
  }
}

/**
 * Publish a complete new file without ever claiming an existing name.
 *
 * An exclusive hard link from a sibling tmp file is atomic on volumes that
 * support it; where hard links are unsupported, an exclusive `wx` create gives
 * the same collision answer (409) even when two saves arrive together.
 */
async function createExclusive(path, bytes, linkImpl) {
  let tmp;
  for (let attempt = 0; attempt < 3 && !tmp; attempt += 1) {
    const candidate = join(dirname(path), '.' + randomUUID() + '.tmp');
    try {
      await writeFile(candidate, bytes, { flag: 'wx' });
      tmp = candidate;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  if (!tmp) throw new Error('Could not create a temporary file.');
  try {
    try {
      await linkImpl(tmp, path);
    } catch (error) {
      if (error.code === 'EEXIST') throw conflict();
      if (!NO_HARDLINK_CODES.has(error.code)) throw error;
      await writeFile(path, bytes, { flag: 'wx' });
    }
  } catch (error) {
    if (error.code === 'EEXIST') throw conflict();
    throw error;
  } finally {
    await rm(tmp, { force: true }).catch(() => {});
  }
}

/**
 * @param {object} options
 * @param {Function} options.listEnvironments  async () => environment records
 */
export function createWorkspaceFiles({ listEnvironments, folders, linkImpl = link }) {
  async function rootsFor(environmentId) {
    if (typeof environmentId === 'string' && environmentId.startsWith('folder:')) {
      const path = await folders?.pathFor(environmentId.slice(7));
      if (!path) throw notFound('That folder');
      return [path];
    }
    const records = await listEnvironments();
    const record = records.find((entry) => entry?.id === environmentId);
    const roots = Array.isArray(record?.workspacePolicy?.roots) ? record.workspacePolicy.roots : [];
    if (!record || roots.length === 0) throw new FilesError('unknown_environment', 'That agent has no folders to browse.', 404);
    return roots.filter((root) => typeof root === 'string' && root);
  }

  /**
   * The real path for a request, checked to be inside the root. For a file
   * that does not exist yet (`forCreate`), its folder must exist and be inside.
   */
  async function locate(environmentId, rootIndex, path, { forCreate = false } = {}) {
    const roots = await rootsFor(environmentId);
    const index = Number(rootIndex ?? 0);
    if (!Number.isInteger(index) || index < 0 || index >= roots.length) throw notFound('That folder');
    const raw = String(path ?? '').replace(/\\/g, '/');
    if (raw.includes('\0') || isAbsolute(raw) || /^[a-zA-Z]:/.test(raw)) throw outside();
    let realRoot;
    try {
      realRoot = await realpath(roots[index]);
    } catch {
      throw notFound('The agent’s folder');
    }
    // A saved folder replaced by a junction must never widen access.
    if (environmentId.startsWith('folder:') && realRoot !== roots[index]) throw outside();
    const wanted = resolve(realRoot, raw);
    if (!isInside(realRoot, wanted)) throw outside();
    let real;
    try {
      real = await realpath(wanted);
    } catch (error) {
      if (error?.code !== 'ENOENT' || !forCreate) throw notFound();
      let parent;
      try {
        parent = await realpath(dirname(wanted));
      } catch {
        throw notFound('That folder');
      }
      if (!isInside(realRoot, parent)) throw outside();
      return { realRoot, real: join(parent, basename(wanted)), exists: false, rootPath: roots[index] };
    }
    // A link inside the folder may point anywhere; follow it and check again.
    if (!isInside(realRoot, real)) throw outside();
    return { realRoot, real, exists: true, rootPath: roots[index] };
  }

  const relPath = (realRoot, real) => relative(realRoot, real).split(sep).join('/');

  return {
    async directory(environmentId, rootIndex) {
      const { real } = await locate(environmentId, rootIndex, '');
      if (!(await stat(real)).isDirectory()) throw notFound('That folder');
      return real;
    },

    /** Every environment's folders, by index, for the phone's folder picker. */
    /**
     * A new file in one of My folders, from the phone. Never over another: a
     * name that is taken gets a number. Only My folders, never a Bot's own.
     */
    async receive(environmentId, name, bytes) {
      if (!String(environmentId).startsWith('folder:')) throw notFound('That folder');
      const { realRoot, rootPath } = await locate(environmentId, 0, '');
      const wanted = safeFileName(name);
      const ext = extname(wanted);
      const stem = wanted.slice(0, wanted.length - ext.length);
      for (let number = 1; number <= 1000; number += 1) {
        const candidate = number === 1 ? wanted : `${stem} (${number})${ext}`;
        const path = join(realRoot, candidate);
        if (await lstat(path).then(() => true, () => false)) continue;
        try {
          await createExclusive(path, bytes, linkImpl);
        } catch (error) {
          if (error.code === 'conflict') continue;
          throw error;
        }
        return { name: candidate, folder: basename(rootPath), size: bytes.length };
      }
      throw conflict();
    },

    async roots() {
      const records = await listEnvironments();
      return records
        .filter((record) => Array.isArray(record?.workspacePolicy?.roots) && record.workspacePolicy.roots.length)
        .map((record) => ({
          environmentId: record.id,
          label: record.label ?? record.id,
          roots: record.workspacePolicy.roots.map((root, index) => ({ index, name: basename(String(root)) || String(root), path: String(root) })),
        }));
    },

    async list(environmentId, rootIndex, path = '') {
      const { realRoot, real } = await locate(environmentId, rootIndex, path);
      const info = await stat(real);
      if (!info.isDirectory()) throw new FilesError('not_a_folder', 'That is a file, not a folder.', 400);
      const dirents = await readdir(real, { withFileTypes: true });
      const entries = [];
      for (const dirent of dirents.slice(0, MAX_ENTRIES)) {
        const full = join(real, dirent.name);
        let type = dirent.isDirectory() ? 'folder' : dirent.isFile() ? 'file' : 'other';
        let size = 0;
        let modifiedAt = null;
        try {
          const entryInfo = await lstat(full);
          modifiedAt = entryInfo.mtime.toISOString();
          if (entryInfo.isSymbolicLink()) {
            // A link is shown for what it points at, if that is inside.
            const target = await realpath(full).catch(() => null);
            if (!target || !isInside(realRoot, target)) {
              type = 'link_outside';
            } else {
              const targetInfo = await stat(target);
              type = targetInfo.isDirectory() ? 'folder' : 'file';
              size = targetInfo.isFile() ? targetInfo.size : 0;
            }
          } else if (entryInfo.isFile()) {
            size = entryInfo.size;
          }
        } catch {
          type = 'other';
        }
        entries.push({ name: dirent.name, type, size, modifiedAt });
      }
      entries.sort((a, b) => (a.type === 'folder') !== (b.type === 'folder')
        ? (a.type === 'folder' ? -1 : 1)
        : a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
      return { path: relPath(realRoot, real), entries, truncated: dirents.length > MAX_ENTRIES };
    },

    /**
     * The size of a file that is still there and may still be opened; null when
     * it is gone, or its folder is no longer the one it was.
     */
    async size(environmentId, rootIndex, path, rootPath) {
      try {
        const located = await locate(environmentId, rootIndex, path);
        if (located.rootPath !== rootPath) return null;
        const info = await stat(located.real);
        return info.isFile() ? info.size : null;
      } catch {
        return null;
      }
    },

    async read(environmentId, rootIndex, path, { image = false } = {}) {
      const { realRoot, real } = await locate(environmentId, rootIndex, path);
      const info = await stat(real);
      if (!info.isFile()) throw new FilesError('not_a_file', 'That is a folder, not a file.', 400);
      const base = { path: relPath(realRoot, real), size: info.size, modifiedAt: info.mtime.toISOString() };
      if (info.size > (image ? MAX_IMAGE_BYTES : MAX_TEXT_BYTES)) return { ...base, kind: 'too_large' };
      const handle = await open(real, 'r');
      let bytes;
      try {
        bytes = await handle.readFile();
      } finally {
        await handle.close();
      }
      const mime = image ? imageMime(bytes) : null;
      if (mime) return { ...base, kind: 'image', mime, data: bytes.toString('base64') };
      if (bytes.length > MAX_TEXT_BYTES) return { ...base, kind: 'too_large' };
      if (looksBinary(bytes)) return { ...base, kind: 'binary', etag: etagOf(bytes) };
      return { ...base, kind: 'text', etag: etagOf(bytes), text: bytes.toString('utf8') };
    },

    /**
     * Save text. `ifMatch` is the etag the phone read; null creates a file that
     * must not exist yet. Anything else that changed the file in between makes
     * this a conflict, and nothing is written.
     */
    async write(environmentId, rootIndex, path, { text, ifMatch }) {
      if (typeof text !== 'string') throw new FilesError('invalid_body', 'A save needs the file’s text.', 400);
      const bytes = Buffer.from(text, 'utf8');
      if (bytes.length > MAX_TEXT_BYTES) throw new FilesError('too_large', 'That file is too large to save from the phone.', 413);
      const located = await locate(environmentId, rootIndex, path, { forCreate: ifMatch === null });
      let mode;
      if (located.exists) {
        const info = await stat(located.real);
        if (!info.isFile()) throw new FilesError('not_a_file', 'That is a folder, not a file.', 400);
        if (ifMatch === null) throw conflict();
        const current = await open(located.real, 'r').then(async (handle) => {
          try { return await handle.readFile(); } finally { await handle.close(); }
        });
        if (looksBinary(current)) throw new FilesError('not_text', 'That file is not text, so it cannot be edited here.', 400);
        if (etagOf(current) !== ifMatch) {
          throw new FilesError('conflict', 'The file changed on the PC since you opened it. Reload it to see the new version.', 409);
        }
        mode = info.mode & 0o777;
      } else if (ifMatch !== null) {
        throw notFound();
      }
      if (ifMatch === null) {
        await createExclusive(located.real, bytes, linkImpl);
      } else {
        await writeFileAtomic(located.real, bytes, { mode });
      }
      const after = await stat(located.real);
      return {
        path: relPath(located.realRoot, located.real),
        size: after.size,
        modifiedAt: after.mtime.toISOString(),
        etag: etagOf(bytes),
      };
    },
  };
}
