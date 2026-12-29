import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockDb = new Map<string, string>();
jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: async (k: string) => mockDb.get(k) ?? null,
    setItem: async (k: string, v: string) => { mockDb.set(k, v); },
    removeItem: async (k: string) => { mockDb.delete(k); },
    getAllKeys: async () => [...mockDb.keys()],
    multiRemove: async (keys: string[]) => { for (const k of keys) mockDb.delete(k); },
  },
}));

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/components/chat/markdown/code-block', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return { CodeBlock: ({ code }: { code: string }) => React.createElement(Native.Text, null, `code:${code}`) };
});
jest.mock('@/components/ui', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  const text = (value: unknown) => React.createElement(Native.Text, null, value as ReactNode);
  return {
    ConfirmSheet: ({ visible, title, onConfirm, onCancel }: { visible: boolean; title: string; onConfirm: () => void; onCancel: () => void }) =>
      visible ? React.createElement(Native.View, null, text(title),
        React.createElement(Native.Pressable, { accessibilityLabel: 'Discard changes', onPress: onConfirm }),
        React.createElement(Native.Pressable, { accessibilityLabel: 'Keep editing', onPress: onCancel })) : null,
    Text: ({ children }: { children: ReactNode }) => text(children),
    Button: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: label, onPress, disabled }, text(label)),
    Chip: ({ label, onPress }: { label: string; onPress: () => void }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: label, onPress }, text(label)),
    ListRow: ({ title, subtitle, onPress }: { title: string; subtitle?: string; onPress?: () => void }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: title, onPress }, text(title), text(subtitle)),
    Icon: () => null,
    AppHeader: ({ variant = 'page', title, leading, trailing }: { variant?: string; title?: string; leading?: ReactNode; trailing?: ReactNode }) =>
      React.createElement(Native.View, { testID: `app-header-${variant}` }, leading, text(title), trailing),
    PressableScale: ({ children, onPress, accessibilityLabel }: { children?: ReactNode; onPress?: () => void; accessibilityLabel?: string }) =>
      React.createElement(Native.Pressable, { accessibilityLabel, onPress }, children),
    TextField: (props: Record<string, unknown>) => React.createElement(Native.View, { ...props, testID: String(props.accessibilityLabel) }),
    EmptyState: ({ title }: { title: string }) => text(title),
    ErrorCard: ({ title, cause, onRetry, retryLabel }: { title: string; cause: string; onRetry?: () => void; retryLabel?: string }) =>
      React.createElement(Native.View, null, text(title), text(cause), onRetry ? React.createElement(Native.Pressable, { accessibilityLabel: retryLabel, onPress: onRetry }) : null),
  };
});

// eslint-disable-next-line import/first
import { FilesPane } from '@/components/terminal/files-pane';
// eslint-disable-next-line import/first
import { noteRecentFile, readRecentFiles } from '@/lib/files/recents';

function fakeGate() {
  let fileText = 'hello\n';
  let etag = 'v1';
  const writes: unknown[] = [];
  const reply = (status: number, body: unknown) =>
    ({ ok: status < 300, status, text: async () => JSON.stringify(body) }) as unknown as Response;
  const fetchGate = jest.fn(async (path: string, init?: RequestInit) => {
    if (path === '/v1/files/roots') {
      return reply(200, { environments: [{ environmentId: 'cc', label: 'Claude Code', roots: [{ index: 0, name: 'app', path: '/app' }] }] });
    }
    if (path.startsWith('/v1/files/list')) {
      return reply(200, { path: '', entries: [{ name: 'src', type: 'folder', size: 0, modifiedAt: null }, { name: 'notes.md', type: 'file', size: 6, modifiedAt: null }], truncated: false });
    }
    if (path.startsWith('/v1/files/read')) {
      return reply(200, { kind: 'text', path: 'notes.md', size: fileText.length, modifiedAt: 'x', etag, text: fileText });
    }
    const body = JSON.parse(String(init?.body));
    writes.push(body);
    if (body.ifMatch !== etag) return reply(409, { error: { message: 'changed', code: 'conflict' } });
    fileText = body.text;
    etag = `v${writes.length + 1}`;
    return reply(200, { path: 'notes.md', size: fileText.length, modifiedAt: 'y', etag });
  });
  return {
    fetchGate,
    writes,
    agentEdits(text: string) { fileText = text; etag = 'agent'; },
  };
}

const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
const allText = (renderer: ReactTestRenderer) =>
  renderer.root.findAll((node) => typeof node.props.children === 'string').map((node) => node.props.children).join('\n');
const press = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll((node) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0].props.onPress();

describe('the Files view', () => {
  it('browses, opens a file, edits and saves it with the version it read', async () => {
    const gate = fakeGate();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, { gatewayFetch: gate.fetchGate, connected: true }));
      await flush();
    });
    expect(allText(renderer)).toContain('notes.md');
    // A folder is said, not printed.
    expect(renderer.root.findAll((n) => n.props.accessibilityLabel === 'src, folder').length).toBeGreaterThan(0);
    expect(allText(renderer)).not.toMatch(/^Folder$/m);
    expect(allText(renderer)).toContain('6 B');

    await act(async () => { press(renderer, 'notes.md'); await flush(); });
    expect(allText(renderer)).toContain('code:hello\n');

    await act(async () => { press(renderer, 'Edit'); await flush(); });
    const editor = renderer.root.findAll((node) => node.props.testID === 'Edit notes.md')[0];
    await act(async () => { editor.props.onChangeText('hello, phone\n'); await flush(); });
    await act(async () => { press(renderer, 'Save'); await flush(); });
    expect(gate.writes).toEqual([{ environmentId: 'cc', root: 0, path: 'notes.md', text: 'hello, phone\n', ifMatch: 'v1' }]);
    expect(allText(renderer)).toContain('code:hello, phone\n');
    act(() => renderer.unmount());
  });

  it('never overwrites a file the agent changed meanwhile, and offers a reload', async () => {
    const gate = fakeGate();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, { gatewayFetch: gate.fetchGate, connected: true }));
      await flush();
    });
    await act(async () => { press(renderer, 'notes.md'); await flush(); });
    await act(async () => { press(renderer, 'Edit'); await flush(); });
    gate.agentEdits('agent wrote this\n');
    const editor = renderer.root.findAll((node) => node.props.testID === 'Edit notes.md')[0];
    await act(async () => { editor.props.onChangeText('mine\n'); await flush(); });
    await act(async () => { press(renderer, 'Save'); await flush(); });
    expect(allText(renderer)).toContain('The file changed on the PC');
    await act(async () => { press(renderer, 'Reload'); await flush(); });
    expect(allText(renderer)).toContain('code:agent wrote this\n');
    act(() => renderer.unmount());
  });

  it('wears the header the other pages wear, and a smaller one over an open file', async () => {
    const gate = fakeGate();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, { gatewayFetch: gate.fetchGate, connected: true, onClose: jest.fn() }));
      await flush();
    });
    const headers = (variant: string) => renderer.root.findAll((n) => n.props.testID === `app-header-${variant}`).length;
    expect(headers('page')).toBeGreaterThan(0);
    await act(async () => { press(renderer, 'notes.md'); await flush(); });
    expect(headers('compact')).toBeGreaterThan(0);
    expect(headers('page')).toBe(0);
    act(() => renderer.unmount());
  });

  it('says so when the phone is not connected', () => {
    let renderer!: ReactTestRenderer;
    act(() => { renderer = create(createElement(FilesPane, { gatewayFetch: jest.fn(), connected: false })); });
    expect(allText(renderer)).toContain('Connect to your PC to see its files');
    act(() => renderer.unmount());
  });
});

function fakeWorkbenchGate() {
  const writes: unknown[] = [];
  const existing = new Set(['notes.md']);
  const reply = (status: number, body: unknown) =>
    ({ ok: status < 300, status, text: async () => JSON.stringify(body) }) as unknown as Response;
  const agentEntries = [
    { name: '.git', type: 'folder', size: 0, modifiedAt: null },
    { name: 'alpha.md', type: 'file', size: 5, modifiedAt: null },
    { name: 'beta.txt', type: 'file', size: 5, modifiedAt: null },
  ];
  const mineEntries = [
    { name: '.hidden', type: 'folder', size: 0, modifiedAt: null },
    { name: 'notes.md', type: 'file', size: 6, modifiedAt: null },
    { name: 'src', type: 'folder', size: 0, modifiedAt: null },
  ];
  const fetchGate = jest.fn(async (path: string, init?: RequestInit) => {
    if (path === '/v1/files/roots') {
      return reply(200, { environments: [{ environmentId: 'cc', label: 'Claude Code', roots: [{ index: 0, name: 'Versutus', path: '/app' }] }] });
    }
    if (path.startsWith('/v1/files/list')) {
      const mine = path.includes('folder%3Areckon') || path.includes('folder:reckon');
      return reply(200, { path: '', entries: mine ? mineEntries : agentEntries, truncated: false });
    }
    if (path.startsWith('/v1/files/read')) {
      if (path.includes('gone')) return reply(404, { error: { message: 'File not found.', code: 'not_found' } });
      const name = decodeURIComponent(path.split('path=')[1] ?? 'notes.md').split('/').pop() ?? 'notes.md';
      return reply(200, { kind: 'text', path: name, size: 6, modifiedAt: 'x', etag: 'v1', text: `text:${name}` });
    }
    const body = JSON.parse(String(init?.body)) as { path: string; text: string; ifMatch: string | null };
    writes.push(body);
    if (body.ifMatch === null && existing.has(body.path)) {
      return reply(409, { error: { message: 'A file with that name already exists.', code: 'conflict' } });
    }
    existing.add(body.path);
    return reply(200, { path: body.path, size: body.text.length, modifiedAt: 'y', etag: 'v2' });
  });
  return { fetchGate, writes };
}

const MINE = [{ environmentId: 'folder:reckon', root: 0, label: 'Reckon', path: 'C:\\Projects\\Reckon' }];
const field = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll((node) => node.props.testID === label)[0];
const labels = (renderer: ReactTestRenderer, names: string[]) =>
  renderer.root.findAll((node) => typeof node.props.onPress === 'function' && names.includes(String(node.props.accessibilityLabel)))
    .map((node) => String(node.props.accessibilityLabel));

describe('Files in the Workbench', () => {
  beforeEach(() => { mockDb.clear(); });

  it('puts My folders first, then the agents’ folders, and remembers an opened file for this Gate only', async () => {
    const gate = fakeWorkbenchGate();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, {
        gatewayFetch: gate.fetchGate, connected: true, scope: 'gw-a', mine: MINE,
      }));
      await flush();
    });
    const chips = labels(renderer, ['Reckon', 'Claude Code']);
    expect(chips[0]).toBe('Reckon');
    expect(chips.indexOf('Reckon')).toBeLessThan(chips.indexOf('Claude Code'));

    await act(async () => { press(renderer, 'notes.md'); await flush(); });
    expect(allText(renderer)).toContain('text:notes.md');
    const recents = await readRecentFiles('gw-a');
    expect(recents).toHaveLength(1);
    expect(recents[0]).toMatchObject({ name: 'notes.md', folder: 'Reckon', location: { environmentId: 'folder:reckon', root: 0, path: 'notes.md' } });
    expect(await readRecentFiles('gw-b')).toEqual([]);
    // Recents say only when it was opened, never who changed it.
    expect(allText(renderer)).not.toContain('changed by');
    act(() => renderer.unmount());
  });

  it('puts hidden folders last, narrows the folder with the filter and says when nothing matches', async () => {
    const gate = fakeWorkbenchGate();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, { gatewayFetch: gate.fetchGate, connected: true, scope: 'gw-a' }));
      await flush();
    });
    expect(labels(renderer, ['.git, folder', 'alpha.md', 'beta.txt'])).toEqual(['alpha.md', 'beta.txt', '.git, folder']);

    await act(async () => { field(renderer, 'Filter this folder').props.onChangeText('ALP'); await flush(); });
    expect(labels(renderer, ['.git, folder', 'alpha.md', 'beta.txt'])).toEqual(['alpha.md']);
    await act(async () => { field(renderer, 'Filter this folder').props.onChangeText('zzz'); await flush(); });
    expect(labels(renderer, ['.git, folder', 'alpha.md', 'beta.txt'])).toEqual([]);
    expect(allText(renderer)).toContain('Nothing matches.');
    act(() => renderer.unmount());
  });

  it('asks for a folder and a name for a new file and never overwrites an existing one', async () => {
    const gate = fakeWorkbenchGate();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, {
        gatewayFetch: gate.fetchGate, connected: true, scope: 'gw-a', mine: MINE, newFile: true,
      }));
      await flush();
    });
    expect(field(renderer, 'New file name')).toBeDefined();
    await act(async () => { field(renderer, 'New file name').props.onChangeText('fresh.txt'); await flush(); });
    await act(async () => { press(renderer, 'Create'); await flush(); });
    expect(gate.writes).toEqual([{ environmentId: 'folder:reckon', root: 0, path: 'fresh.txt', text: '', ifMatch: null }]);
    expect((await readRecentFiles('gw-a')).map((row) => row.name)).toEqual(['fresh.txt']);

    await act(async () => { press(renderer, 'Back'); await flush(); });
    await act(async () => { press(renderer, 'New file'); await flush(); });
    await act(async () => { field(renderer, 'New file name').props.onChangeText('notes.md'); await flush(); });
    await act(async () => { press(renderer, 'Create'); await flush(); });
    expect(allText(renderer)).toContain('A file with that name already exists.');
    expect(gate.writes).toHaveLength(2);
    act(() => renderer.unmount());
  });

  it('opens a start file, puts opening or saving first once, and drops a file that is gone', async () => {
    const gate = fakeWorkbenchGate();
    const start = { environmentId: 'folder:reckon', root: 0, path: 'notes.md' };
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, {
        gatewayFetch: gate.fetchGate, connected: true, scope: 'gw-a', mine: MINE, start,
      }));
      await flush();
    });
    expect(allText(renderer)).toContain('text:notes.md');
    expect((await readRecentFiles('gw-a')).map((row) => row.name)).toEqual(['notes.md']);

    await act(async () => { press(renderer, 'Back'); await flush(); });
    await act(async () => { press(renderer, 'Claude Code'); await flush(); });
    await act(async () => { press(renderer, 'alpha.md'); await flush(); });
    await act(async () => { press(renderer, 'Back'); await flush(); });
    await act(async () => { press(renderer, 'Reckon'); await flush(); });
    await act(async () => { press(renderer, 'notes.md'); await flush(); });
    expect((await readRecentFiles('gw-a')).map((row) => row.name)).toEqual(['notes.md', 'alpha.md']);
    await act(async () => { press(renderer, 'Edit'); await flush(); });
    await act(async () => { field(renderer, 'Edit notes.md').props.onChangeText('saved'); await flush(); });
    await act(async () => { press(renderer, 'Save'); await flush(); });
    expect((await readRecentFiles('gw-a')).map((row) => row.name)).toEqual(['notes.md', 'alpha.md']);
    act(() => renderer.unmount());

    // A file the Gate no longer has says so and leaves the list.
    await noteRecentFile('gw-a', { location: { ...start, path: 'gone.md' }, name: 'gone.md', folder: 'Reckon', at: Date.now() });
    const gone = fakeWorkbenchGate();
    await act(async () => {
      renderer = create(createElement(FilesPane, {
        gatewayFetch: gone.fetchGate, connected: true, scope: 'gw-a', mine: MINE,
        start: { ...start, path: 'gone.md' },
      }));
      await flush();
    });
    expect(allText(renderer)).toContain('That file is no longer there.');
    expect((await readRecentFiles('gw-a')).map((row) => row.name)).not.toContain('gone.md');
    act(() => renderer.unmount());
  });
});

describe('leaving the editor', () => {
  it('asks before Back or closing drops a change, and Back returns to the list first', async () => {
    const gate = fakeGate();
    const handle: { current: import('@/components/terminal/files-pane').FilesPaneHandle | null } = { current: null };
    const close = jest.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, { gatewayFetch: gate.fetchGate, connected: true, ref: handle }));
      await flush();
    });
    await act(async () => { await flush(); });
    const tap = async (label: string) => { await act(async () => { press(renderer, label); await flush(); }); };
    const type = async (text: string) => {
      await act(async () => { renderer.root.findAll((n) => n.props.testID === 'Edit notes.md')[0].props.onChangeText(text); });
    };

    await tap('notes.md');
    await act(async () => { handle.current!.back(close); });
    expect(close).not.toHaveBeenCalled();
    expect(allText(renderer)).toContain('src');

    await tap('notes.md');
    await tap('Edit');
    await type('changed');
    for (const leave of [() => press(renderer, 'Back'), () => handle.current!.back(close)]) {
      await act(async () => { leave(); });
      expect(allText(renderer)).toContain('Discard changes?');
      await tap('Keep editing');
    }
    expect(close).not.toHaveBeenCalled();
    await act(async () => { handle.current!.back(close); });
    await tap('Discard changes');
    expect(allText(renderer)).toContain('src');
    await act(async () => { handle.current!.back(close); });
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('the Files page', () => {
  it('is headed Files, with its way back named for where it goes and New file beside it', async () => {
    const gate = fakeGate();
    const close = jest.fn();
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesPane, { gatewayFetch: gate.fetchGate, connected: true, onClose: close }));
      await flush();
    });
    await act(async () => { await flush(); });
    expect(allText(renderer)).toContain('Files');
    const has = (label: string) => renderer.root.findAll((n) => n.props.accessibilityLabel === label && n.props.onPress).length > 0;
    expect(has('New file')).toBe(true);
    // Nothing is above the top of a place.
    expect(has('Up')).toBe(false);
    await act(async () => { press(renderer, 'Back to Tools'); });
    expect(close).toHaveBeenCalled();
    await act(async () => { press(renderer, 'notes.md'); await flush(); });
    expect(has('Back')).toBe(true);
    expect(has('Back to Tools')).toBe(false);
    act(() => renderer.unmount());
  });
});

describe('Files offline with an unsaved edit', () => {
  it('asks before every way out, and keeps the edit until the connection returns', async () => {
    const gate = fakeGate();
    const handle: { current: import('@/components/terminal/files-pane').FilesPaneHandle | null } = { current: null };
    const close = jest.fn();
    const pane = (connected: boolean) =>
      createElement(FilesPane, { gatewayFetch: gate.fetchGate, connected, ref: handle, onClose: close });
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(pane(true)); await flush(); });
    await act(async () => { await flush(); });
    const tap = async (label: string) => { await act(async () => { press(renderer, label); await flush(); }); };

    await tap('notes.md');
    await tap('Edit');
    await act(async () => { renderer.root.findAll((n) => n.props.testID === 'Edit notes.md')[0].props.onChangeText('changed'); });
    await act(async () => { renderer.update(pane(false)); });

    for (const leave of [() => press(renderer, 'Back to Tools'), () => handle.current!.back(close)]) {
      await act(async () => { leave(); });
      expect(allText(renderer)).toContain('Discard changes?');
      expect(close).not.toHaveBeenCalled();
      await tap('Keep editing');
    }

    await act(async () => { renderer.update(pane(true)); await flush(); });
    expect(renderer.root.findAll((n) => n.props.testID === 'Edit notes.md')[0].props.value).toBe('changed');

    await act(async () => { renderer.update(pane(false)); });
    await tap('Back to Tools');
    await tap('Discard changes');
    expect(close).toHaveBeenCalledTimes(1);
    await act(async () => renderer.unmount());
  });
});

describe('the path line', () => {
  it('is not there at the top of a place', async () => {
    const gate = fakeGate();
    let renderer!: ReactTestRenderer;
    await act(async () => { renderer = create(createElement(FilesPane, { gatewayFetch: gate.fetchGate, connected: true })); await flush(); });
    await act(async () => { await flush(); });
    const paths = () => renderer.root.findAll((n) => typeof n.props.children === 'string' && /^\//.test(n.props.children));
    expect(paths()).toHaveLength(0);
    await act(async () => { press(renderer, 'src, folder'); await flush(); });
    expect(paths().length).toBeGreaterThan(0);
    await act(async () => renderer.unmount());
  });
});
