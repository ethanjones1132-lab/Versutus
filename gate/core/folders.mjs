import { createHash } from 'node:crypto';
import { mkdir, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, parse, resolve } from 'node:path';
import { readJsonFile, writeFileAtomic } from './atomic-file.mjs';
import { FilesError } from './workspace-files.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const idFor = (path) => digest(path.toLowerCase()).slice(0, 12);
const invalid = (message) => new FilesError('invalid_folder', message, 400);

function check(path) {
  if (typeof path !== 'string' || !path || path.includes('\0')) throw invalid('Enter a full path.');
  if (/^[\\/]{2}/.test(path)) throw invalid('Choose a folder on this PC, outside network shares.');
  if (/^[A-Za-z]:[\\/]*$/.test(path) || (isAbsolute(path) && resolve(path) === parse(resolve(path)).root)) {
    throw new FilesError('whole_drive', 'Choose a folder inside the drive.', 400);
  }
  if (!isAbsolute(path) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(path))) throw invalid('Enter a full path.');
}

async function folderFor(input) {
  check(input);
  const path = await realpath(input).catch(() => null);
  if (!path) throw invalid('That folder is missing or cannot be opened.');
  check(path);
  const info = await stat(path).catch(() => null);
  if (!info?.isDirectory()) throw invalid('Choose a folder instead of a file.');
  return { id: idFor(path), name: basename(path), path };
}

export function foldersFor(home, owner) {
  return createFolderStore({ file: resolve(home, 'folders', digest(owner) + '.json') });
}

export function createFolderStore({ file }) {
  async function list() {
    const { state, value } = await readJsonFile(file);
    if (state === 'missing') return [];
    if (state !== 'ok' || !Array.isArray(value) || value.length > 30 || value.some((row) =>
      typeof row?.path !== 'string' || !isAbsolute(row.path) || row.id !== idFor(row.path) || row.name !== basename(row.path))) {
      throw new FilesError('folders_unreadable', 'The Gate could not read My folders.', 500);
    }
    return value;
  }
  return {
    list,
    async replace(paths) {
      if (!Array.isArray(paths) || paths.length > 30) throw invalid('Choose up to 30 folders.');
      // A folder already saved is kept unchecked, so one that has gone missing
      // never blocks adding or removing the others.
      const saved = new Map((await list()).map((row) => [row.path, row]));
      const unique = new Map();
      for (const input of paths) {
        const folder = saved.get(input) ?? (await folderFor(input));
        unique.set(folder.id, folder);
      }
      const folders = [...unique.values()];
      await mkdir(dirname(file), { recursive: true });
      await writeFileAtomic(file, JSON.stringify(folders), { mode: 0o600 });
      return folders;
    },
    async pathFor(id) {
      return (await list()).find((row) => row.id === id)?.path ?? null;
    },
  };
}
