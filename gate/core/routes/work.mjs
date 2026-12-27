import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { listWork, normalizePath, peekTranscript } from '../work/list.mjs';
import { transcriptDirFor } from '../cli-environments/backends/claude-code.mjs';

const WORK_ADAPTERS = new Set(['claude-code', 'codex', 'opencode']);
const PER_TOOL = 30;

/** Claude Code transcripts are files, so listing them never starts the CLI. */
async function claudeCodeFolders(claudeHome, folderPath) {
  const dir = transcriptDirFor(claudeHome, folderPath);
  const names = await readdir(dir).catch(() => []);
  const files = names.filter((name) => name.endsWith('.jsonl'));
  const infos = await Promise.all(files.map(async (name) => {
    const path = join(dir, name);
    const info = await stat(path).catch(() => null);
    return info ? { path, id: name.slice(0, -'.jsonl'.length), mtimeMs: info.mtimeMs } : null;
  }));
  const newest = infos.filter(Boolean).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, PER_TOOL);
  return Promise.all(newest.map(async ({ path, id, mtimeMs }) => {
    const peeked = await peekTranscript(path).catch(() => ({ title: null, lastTimestamp: null }));
    return {
      id,
      title: peeked.title,
      last_active: peeked.lastTimestamp ?? mtimeMs,
    };
  }));
}

function matchFolder(session, folders) {
  const path = session.cwd ?? session.directory ?? session.location?.directory;
  if (typeof path === 'string') {
    const key = normalizePath(path);
    const found = folders.find((folder) => normalizePath(folder.path) === key);
    if (found) return found;
  }
  return folders.find((folder) => folder.id === null) ?? folders[0];
}

/**
 * `GET /v1/work`: chats across every allowed folder and every tool, plus the
 * folders offered on the phone. Nothing here starts a tool to list it: only
 * already-running handles and Claude Code's own transcript files are read.
 */
export function createWorkHandler({
  backendManager,
  foldersFor,
  claudeHome,
  desk = null,
}) {
  return async function handleWork(callerId) {
    const entries = (await backendManager.describe()).filter((entry) => WORK_ADAPTERS.has(entry.adapterId));
    const store = foldersFor(callerId);
    const allowed = (await store.list()).filter((row) => row.chats === true);
    const usualPath = entries.find((entry) => typeof entry.workspaceRoot === 'string' && entry.workspaceRoot)?.workspaceRoot ?? null;
    const folders = [
      ...(usualPath ? [{ id: null, name: basename(usualPath), path: usualPath, there: true }] : []),
    ];
    for (const row of allowed) {
      const resolved = await store.chatPathFor(row.id);
      folders.push({
        id: row.id,
        name: row.name,
        path: row.path,
        there: Boolean(resolved),
      });
    }
    const paths = folders.filter((folder) => folder.there !== false).map((folder) => folder.path);

    // Resolve running handles once, and ask Codex for all folders in one call.
    const handles = new Map();
    const codexRows = new Map();
    await Promise.all(entries.map(async (entry) => {
      if (entry.adapterId === 'claude-code') return;
      const handle = await backendManager.getIfAnswering(entry.id).catch(() => null);
      handles.set(entry.id, handle);
      if (entry.adapterId === 'codex' && typeof handle?.listWorkSessions === 'function') {
        const rows = await handle.listWorkSessions(paths, { limit: PER_TOOL }).catch(() => null);
        if (rows) {
          for (const row of rows) row.__folder = matchFolder(row, folders).id;
          codexRows.set(entry.id, rows);
        }
      }
    }));

    const backends = entries.map((entry) => {
      const label = entry.label ?? entry.adapterId;
      if (entry.adapterId === 'claude-code') {
        return {
          id: entry.id,
          label,
          list: (folderPath) => claudeCodeFolders(claudeHome, folderPath),
        };
      }
      if (entry.adapterId === 'codex') {
        const rows = codexRows.get(entry.id);
        return {
          id: entry.id,
          label,
          async list(_folderPath, folder) {
            if (!rows) throw new Error(`${label} is not answering`);
            return rows.filter((row) => row.__folder === folder.id);
          },
        };
      }
      const handle = handles.get(entry.id) ?? null;
      if (!handle) {
        return {
          id: entry.id,
          label,
          async list() { throw new Error(`${label} is not answering`); },
        };
      }
      if (typeof handle.inFolder === 'function') {
        return {
          id: entry.id,
          label,
          list: (folderPath) => handle.inFolder(folderPath).listSessions(PER_TOOL),
        };
      }
      // One read of an unscoped handle, attributed to its folder once.
      let cached = null;
      return {
        id: entry.id,
        label,
        async list(_folderPath, folder) {
          if (!cached) cached = await handle.listSessions(PER_TOOL);
          return cached.filter((row) => matchFolder(row, folders).id === folder.id);
        },
      };
    });

    const result = await listWork({ backends, folders, limit: PER_TOOL });
    if (desk) {
      await desk.look({ chats: result.chats });
      for (const chat of result.chats) {
        const state = desk.stateOf(chat.backendId, chat);
        if (state) chat.desk = state;
      }
    }
    return result;
  };
}
