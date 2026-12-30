/**
 * The phone's side of the Gate's file routes (gate/core/workspace-files.mjs):
 * the agents' folders, a folder's entries, a file's text, and a save that
 * names the version it edited.
 */

export type WorkspaceRoot = { index: number; name: string; path: string };
export type WorkspaceEnvironment = { environmentId: string; label: string; roots: WorkspaceRoot[] };
export type FolderEntry = { name: string; type: 'folder' | 'file' | 'link_outside' | 'other'; size: number; modifiedAt: string | null };
export type FolderListing = { path: string; entries: FolderEntry[]; truncated: boolean };
export type FileRead =
  | { kind: 'text'; path: string; size: number; modifiedAt: string; etag: string; text: string }
  | { kind: 'binary'; path: string; size: number; modifiedAt: string; etag: string }
  | { kind: 'too_large'; path: string; size: number; modifiedAt: string };
export type FileSaved = { path: string; size: number; modifiedAt: string; etag: string };

export type FileLocation = { environmentId: string; root: number; path: string };

type GatewayFetch = (path: string, init?: RequestInit) => Promise<Response>;

/** A refusal from the Gate, with its code (`conflict`, `outside_workspace`, …). */
export class FilesRequestError extends Error {
  constructor(message: string, readonly code: string, readonly status: number) {
    super(message);
    this.name = 'FilesRequestError';
  }
}

async function json<T>(response: Response): Promise<T> {
  const raw = await response.text();
  let body: unknown;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch {
    throw new FilesRequestError(`The Gate answered with something unreadable (HTTP ${response.status}).`, 'unreadable', response.status);
  }
  if (!response.ok) {
    const error = (body as { error?: { message?: unknown; code?: unknown } }).error;
    throw new FilesRequestError(
      typeof error?.message === 'string' ? error.message : `The Gate refused (HTTP ${response.status}).`,
      typeof error?.code === 'string' ? error.code : 'http_error',
      response.status,
    );
  }
  return body as T;
}

function query(location: FileLocation): string {
  return `environmentId=${encodeURIComponent(location.environmentId)}&root=${location.root}&path=${encodeURIComponent(location.path)}`;
}

export async function listWorkspaceRoots(fetchGate: GatewayFetch): Promise<WorkspaceEnvironment[]> {
  const body = await json<{ environments?: WorkspaceEnvironment[] }>(await fetchGate('/v1/files/roots'));
  return Array.isArray(body.environments) ? body.environments : [];
}

export async function listFolder(fetchGate: GatewayFetch, location: FileLocation): Promise<FolderListing> {
  return json<FolderListing>(await fetchGate(`/v1/files/list?${query(location)}`));
}

export async function readWorkspaceFile(fetchGate: GatewayFetch, location: FileLocation): Promise<FileRead> {
  return json<FileRead>(await fetchGate(`/v1/files/read?${query(location)}`));
}

/** As `readWorkspaceFile`, but a picture comes back as a picture. */
export async function readFileToShow(
  fetchGate: GatewayFetch,
  location: FileLocation,
): Promise<FileRead | { kind: 'image'; path: string; size: number; mime: string; data: string }> {
  return json(await fetchGate(`/v1/files/read?${query(location)}&image=1`));
}

/**
 * Where a picture a reply names could be: a relative path in any of the agent's
 * folders, an absolute one only inside the folder that holds it. The Gate still
 * checks every read.
 */
export function workspaceLocations(path: string, roots: WorkspaceRoot[]): { root: number; path: string }[] {
  const slashed = path.replace(/\\/g, '/');
  if (!slashed.startsWith('/') && !/^[a-z]:/i.test(slashed)) {
    return roots.map((root) => ({ root: root.index, path: slashed.replace(/^(\.\/)+/, '') }));
  }
  return roots.flatMap((root) => {
    const folder = root.path.replace(/\\/g, '/').replace(/\/+$/, '');
    // Windows paths do not care about case; others do.
    const fold = (value: string) => (/^[a-z]:/i.test(folder) ? value.toLowerCase() : value);
    return fold(slashed).startsWith(`${fold(folder)}/`)
      ? [{ root: root.index, path: slashed.slice(folder.length + 1) }]
      : [];
  });
}

/** A picture in the agent's folders, as a data address the image view can draw. */
export async function loadWorkspaceImage(fetchGate: GatewayFetch, environmentId: string, path: string): Promise<string> {
  const environment = (await listWorkspaceRoots(fetchGate)).find((entry) => entry.environmentId === environmentId);
  if (!environment) throw new FilesRequestError('This agent has no folders to read from.', 'unknown_environment', 404);
  let failure = new FilesRequestError('That picture is outside the agent’s folders.', 'outside_workspace', 403);
  for (const location of workspaceLocations(path, environment.roots)) {
    try {
      const read = await json<{ kind: string; mime?: string; data?: string }>(
        await fetchGate(`/v1/files/read?${query({ environmentId, ...location })}&image=1`),
      );
      if (read.kind === 'image') return `data:${read.mime};base64,${read.data}`;
      throw new FilesRequestError(
        read.kind === 'too_large' ? 'That picture is too large to show on the phone.' : 'That file is not a picture the phone can show.',
        read.kind,
        200,
      );
    } catch (error) {
      if (!(error instanceof FilesRequestError) || error.code !== 'not_found') throw error;
      failure = error;
    }
  }
  throw failure;
}

/** Save text over the version `ifMatch` names; null creates a new file. */
export async function saveWorkspaceFile(
  fetchGate: GatewayFetch,
  location: FileLocation,
  text: string,
  ifMatch: string | null,
): Promise<FileSaved> {
  return json<FileSaved>(await fetchGate('/v1/files/write', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ environmentId: location.environmentId, root: location.root, path: location.path, text, ifMatch }),
  }));
}

/** The folder above a path ('' at the top). */
export function parentPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  parts.pop();
  return parts.join('/');
}

export function joinPath(folder: string, name: string): string {
  return folder ? `${folder}/${name}` : name;
}

/** A size in the units people read: 12 B, 3.4 KB, 1.2 MB. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A code-block language for a file name, for the viewer's colouring. */
export function languageFor(name: string): string | undefined {
  const extension = name.toLowerCase().split('.').pop() ?? '';
  const map: Record<string, string> = {
    ts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
    json: 'json', md: 'markdown', py: 'python', rs: 'rust', go: 'go', sh: 'bash', ps1: 'powershell',
    yml: 'yaml', yaml: 'yaml', toml: 'toml', css: 'css', html: 'html', sql: 'sql', diff: 'diff',
  };
  return map[extension];
}
