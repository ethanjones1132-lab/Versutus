/**
 * What an approval request would do, read from each tool's own words, so a
 * chat's mode can settle it the same way for every tool (chat-modes.mjs).
 * Anything not recognised is `other`, which Auto still asks about.
 */

const CLAUDE_EDIT = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
const CLAUDE_READ = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite']);

const strings = (values) => values.filter((value) => typeof value === 'string' && value);

/** Claude Code: a tool name and its input. */
export function claudeChange(tool, input = {}) {
  if (tool === 'Bash' || tool === 'BashOutput' || tool === 'KillShell') return { kind: 'command' };
  if (CLAUDE_EDIT.has(tool)) return { kind: 'edit', paths: strings([input.file_path, input.notebook_path, input.path]) };
  if (CLAUDE_READ.has(tool)) return { kind: 'read' };
  return { kind: 'other' };
}

/**
 * Codex: the approval method and its params. Its request to edit names no file,
 * so `files` carries the ones the item announced just before it. With none
 * known the edit names nothing and is asked about.
 */
export function codexChange(method, params = {}, files = []) {
  const name = String(method ?? '');
  if (/command|exec/i.test(name)) return { kind: 'command' };
  if (/filechange|patch/i.test(name)) {
    const changes = params.changes ?? params.fileChanges;
    const paths = Array.isArray(changes)
      ? strings(changes.map((change) => change?.path))
      : changes && typeof changes === 'object' ? Object.keys(changes) : [];
    const named = strings([...paths, params.path, ...files]);
    // A request to write under a folder for the rest of the chat counts it too.
    return { kind: 'edit', paths: named.length ? strings([...named, params.grantRoot]) : [] };
  }
  return { kind: 'other' };
}

const OPENCODE_READ = new Set(['read', 'glob', 'grep', 'list', 'webfetch', 'websearch', 'codesearch', 'todoread', 'todowrite']);

/** OpenCode: the permission name and what it names. */
export function openCodeChange(permission, { resources = [], patterns = [], metadata = {} } = {}) {
  if (permission === 'bash') return { kind: 'command' };
  if (permission === 'edit' || permission === 'write' || permission === 'patch') {
    return { kind: 'edit', paths: strings([...resources, ...patterns, metadata.filepath, metadata.filePath]) };
  }
  if (OPENCODE_READ.has(permission)) return { kind: 'read' };
  return { kind: 'other' };
}

const ACP_READ = new Set(['read', 'search', 'think', 'fetch']);

/** ACP: the tool call's kind and the places it names. */
export function acpChange(toolCall = {}) {
  const kind = toolCall.kind;
  if (kind === 'execute') return { kind: 'command' };
  if (kind === 'edit' || kind === 'delete' || kind === 'move') {
    const locations = Array.isArray(toolCall.locations) ? toolCall.locations : [];
    return { kind: 'edit', paths: strings(locations.map((place) => place?.path)) };
  }
  if (ACP_READ.has(kind)) return { kind: 'read' };
  return { kind: 'other' };
}
