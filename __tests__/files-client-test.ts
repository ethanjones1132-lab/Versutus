import {
  FilesRequestError,
  formatSize,
  joinPath,
  languageFor,
  listFolder,
  listWorkspaceRoots,
  parentPath,
  readWorkspaceFile,
  saveWorkspaceFile,
} from '@/lib/files/client';

function gate(status: number, body: unknown) {
  const calls: { path: string; init?: RequestInit }[] = [];
  const fetchGate = jest.fn(async (path: string, init?: RequestInit) => {
    calls.push({ path, init });
    return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body) } as unknown as Response;
  });
  return { fetchGate, calls };
}

describe('the phone side of the file routes', () => {
  it('asks for the right folder and file, with every part of the path encoded', async () => {
    const listing = { path: 'src', entries: [{ name: 'a.ts', type: 'file', size: 3, modifiedAt: null }], truncated: false };
    const { fetchGate, calls } = gate(200, listing);
    await expect(listFolder(fetchGate, { environmentId: 'claude code', root: 1, path: 'src/my dir' })).resolves.toEqual(listing);
    expect(calls[0].path).toBe('/v1/files/list?environmentId=claude%20code&root=1&path=src%2Fmy%20dir');

    const text = gate(200, { kind: 'text', path: 'a.ts', size: 3, modifiedAt: 'x', etag: 'e1', text: 'abc' });
    await expect(readWorkspaceFile(text.fetchGate, { environmentId: 'cc', root: 0, path: 'a.ts' })).resolves.toMatchObject({ kind: 'text', text: 'abc' });
    expect(text.calls[0].path).toBe('/v1/files/read?environmentId=cc&root=0&path=a.ts');

    const roots = gate(200, { environments: [{ environmentId: 'cc', label: 'Claude Code', roots: [{ index: 0, name: 'app', path: 'C:/app' }] }] });
    await expect(listWorkspaceRoots(roots.fetchGate)).resolves.toHaveLength(1);
  });

  it('saves with the version it edited, and a conflict arrives as its own code', async () => {
    const { fetchGate, calls } = gate(200, { path: 'a.ts', size: 4, modifiedAt: 'x', etag: 'e2' });
    await saveWorkspaceFile(fetchGate, { environmentId: 'cc', root: 0, path: 'a.ts' }, 'abcd', 'e1');
    expect(calls[0].path).toBe('/v1/files/write');
    expect(calls[0].init?.method).toBe('PUT');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ environmentId: 'cc', root: 0, path: 'a.ts', text: 'abcd', ifMatch: 'e1' });

    const conflict = gate(409, { error: { message: 'The file changed on the PC since you opened it.', code: 'conflict' } });
    const failure = saveWorkspaceFile(conflict.fetchGate, { environmentId: 'cc', root: 0, path: 'a.ts' }, 'x', 'old');
    await expect(failure).rejects.toBeInstanceOf(FilesRequestError);
    await expect(failure).rejects.toMatchObject({ code: 'conflict', status: 409 });

    const garbled = { ok: false, status: 502, text: async () => '<html>' } as unknown as Response;
    await expect(listWorkspaceRoots(async () => garbled)).rejects.toMatchObject({ code: 'unreadable' });
  });

  it('walks paths and names sizes and languages plainly', () => {
    expect(parentPath('src/lib/a')).toBe('src/lib');
    expect(parentPath('src')).toBe('');
    expect(parentPath('')).toBe('');
    expect(joinPath('', 'a')).toBe('a');
    expect(joinPath('src', 'a')).toBe('src/a');
    expect(formatSize(12)).toBe('12 B');
    expect(formatSize(3500)).toBe('3.4 KB');
    expect(formatSize(50_000)).toBe('49 KB');
    expect(formatSize(1_300_000)).toBe('1.2 MB');
    expect(languageFor('main.TS')).toBe('typescript');
    expect(languageFor('notes')).toBeUndefined();
  });
});
