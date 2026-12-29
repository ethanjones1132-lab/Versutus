import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockDb = new Map<string, string>();
const mockFetch = jest.fn();
const mockTools: {
  scope?: string;
  connected: boolean;
  offline: string;
  supportsFolders: boolean;
  mine: { environmentId: string; root: number; label: string; path: string }[];
  folderError?: string;
  changeFolders: jest.Mock;
} = {
  scope: 'gw-a',
  connected: true,
  offline: 'Can’t reach Ethanspc',
  supportsFolders: true,
  mine: [{ environmentId: 'folder:reckon', root: 0, label: 'Reckon', path: 'C:\\Projects\\Reckon' }],
  changeFolders: jest.fn(async () => undefined),
};

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
  removeItem: jest.fn(async () => undefined),
  getAllKeys: jest.fn(async () => []),
  multiRemove: jest.fn(async () => undefined),
}));
jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: async (k: string) => mockDb.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      mockDb.set(k, v);
    },
    removeItem: async (k: string) => {
      mockDb.delete(k);
    },
    getAllKeys: async () => [...mockDb.keys()],
    multiRemove: async (keys: string[]) => {
      for (const k of keys) mockDb.delete(k);
    },
  },
}));
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
const mockGate: Record<string, unknown> = { gatewayFetch: mockFetch };
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGate }));
jest.mock('@/context/tools-provider', () => ({ useTools: () => mockTools }));
jest.mock('@/components/tools/use-front-bot', () => ({
  useFrontBot: () => ({ front: undefined, tone: { from: '#aaaaaa', to: '#333333' } }),
}));
jest.mock('@/components/terminal/files-pane', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    FilesPane: (props: { scope?: string; start?: { path: string }; newFile?: boolean }) =>
      React.createElement(Native.View, {
        testID: 'pane',
        scope: props.scope,
        start: props.start?.path ?? '',
        newFile: !!props.newFile,
      } as unknown as React.ComponentProps<typeof Native.View>),
  };
});
jest.mock('@/components/tools/button-sheet', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return { AddFolder: () => React.createElement(Native.Text, null, 'AddFolder') };
});
jest.mock('@/components/ui', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  const text = (value: unknown) => React.createElement(Native.Text, null, value as ReactNode);
  return {
    BaseSheet: ({ children, visible }: { children: ReactNode; visible: boolean }) =>
      visible ? React.createElement(Native.View, null, children) : null,
    Button: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: label, onPress, disabled }, text(label)),
    ConfirmSheet: ({
      visible,
      title,
      message,
      confirmLabel,
      onCancel,
      onConfirm,
    }: {
      visible: boolean;
      title: string;
      message: string;
      confirmLabel: string;
      onCancel: () => void;
      onConfirm: () => void;
    }) =>
      visible
        ? React.createElement(
            Native.View,
            null,
            text(title),
            text(message),
            React.createElement(Native.Pressable, { accessibilityLabel: confirmLabel, onPress: onConfirm }),
            React.createElement(Native.Pressable, { accessibilityLabel: 'Cancel', onPress: onCancel }),
          )
        : null,
    Icon: () => null,
    Screen: ({ children }: { children: ReactNode }) => React.createElement(Native.View, null, children),
    Text: ({ children }: { children: ReactNode }) => text(children),
  };
});

// eslint-disable-next-line import/first
import { FilesSection } from '@/components/tools/files-section';
// eslint-disable-next-line import/first
import { noteRecentFile } from '@/lib/files/recents';

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};
const painted = (renderer: ReactTestRenderer) => {
  const text = (node: unknown): string => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(text).join('');
    if (node && typeof node === 'object' && 'children' in node) return text(node.children);
    return '';
  };
  return text(renderer.toJSON());
};
const buttons = (renderer: ReactTestRenderer, label: string) =>
  renderer.root.findAll(
    (node) => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function',
  );
const press = (renderer: ReactTestRenderer, label: string) => buttons(renderer, label)[0].props.onPress();
const contains = (node: ReactNode, name: string): boolean => {
  if (typeof node === 'string') return node.includes(name);
  if (Array.isArray(node)) return node.some((child) => contains(child, name));
  if (node && typeof node === 'object' && 'props' in node) {
    return contains((node as { props: { children?: ReactNode } }).props.children, name);
  }
  return false;
};
const pressRecent = (renderer: ReactTestRenderer, name: string) => {
  const row = renderer.root.findAll(
    (node) => node.props.accessibilityRole === 'button' && contains(node.props.children, name),
  )[0];
  row.props.onPress();
};
const pane = (renderer: ReactTestRenderer) =>
  renderer.root.findAll((node) => node.props.testID === 'pane')[0];

beforeEach(() => {
  mockDb.clear();
  mockTools.scope = 'gw-a';
  mockTools.connected = true;
  mockTools.supportsFolders = true;
  mockTools.folderError = undefined;
  mockTools.changeFolders = jest.fn(async () => undefined);
});

describe('FilesSection', () => {
  it('shows three recents with their folder and when they were opened, and refuses offline taps', async () => {
    for (let i = 0; i < 5; i += 1) {
      await noteRecentFile('gw-a', {
        location: { environmentId: 'cc', root: 0, path: 'file' + i },
        name: 'file' + i,
        folder: 'Versutus',
        at: Date.now() - i * 1000,
      });
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesSection));
      await flush();
    });
    expect(painted(renderer)).toContain('file4');
    expect(painted(renderer)).toContain('file2');
    expect(painted(renderer)).not.toContain('file1');
    expect(painted(renderer)).not.toContain('file0');
    expect(painted(renderer)).toContain('Versutus · Opened just now');
    expect(painted(renderer)).not.toContain('changed by');

    mockTools.connected = false;
    await act(async () => {
      press(renderer, 'Browse');
      await flush();
    });
    expect(painted(renderer)).toContain('Can’t reach Ethanspc');
    expect(pane(renderer)).toBeUndefined();
    act(() => renderer.unmount());
  });

  it('says removing a My folder deletes nothing on the PC', async () => {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesSection));
      await flush();
    });
    await act(async () => {
      press(renderer, 'My folders');
      await flush();
    });
    await act(async () => {
      press(renderer, 'Remove');
      await flush();
    });
    expect(painted(renderer)).toContain('Nothing on your PC will be deleted.');
    await act(async () => {
      buttons(renderer, 'Remove').slice(-1)[0].props.onPress();
      await flush();
    });
    expect(mockTools.changeFolders).toHaveBeenCalledWith('C:\\Projects\\Reckon', true);
    act(() => renderer.unmount());
  });

  it('closes the browser when the Gate changes so an old file is never shown', async () => {
    await noteRecentFile('gw-a', {
      location: { environmentId: 'cc', root: 0, path: 'old.md' },
      name: 'old.md',
      folder: 'Versutus',
      at: Date.now(),
    });
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesSection));
      await flush();
    });
    expect([...mockDb.keys()]).toEqual(['versutus:recent-files:gw-a']);
    expect(painted(renderer)).toContain('old.md');
    await act(async () => {
      pressRecent(renderer, 'old.md');
      await flush();
    });
    expect(pane(renderer).props.start).toBe('old.md');

    mockTools.scope = 'gw-b';
    await act(async () => {
      renderer.update(createElement(FilesSection));
      await flush();
    });
    expect(pane(renderer)).toBeUndefined();
    expect(painted(renderer)).not.toContain('old.md');
    act(() => renderer.unmount());
  });
});

it('gives Android Back to the open pane, and asks it before leaving', () => {
  const source = jest.requireActual<typeof import('node:fs')>('node:fs').readFileSync('src/components/tools/files-section.tsx', 'utf8');
  expect(source).toContain('pane.current.back(done)');
  expect(source).toContain('onClose={done}');
});

describe('My folders: chats in a folder', () => {
  async function openFolders() {
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(createElement(FilesSection));
      await flush();
    });
    await act(async () => {
      press(renderer, 'My folders');
      await flush();
    });
    return renderer;
  }
  const switches = (renderer: ReactTestRenderer) =>
    renderer.root.findAll((node) => node.props.accessibilityLabel === 'Chats can work here, Reckon'
      && typeof node.props.onValueChange === 'function');

  afterEach(() => {
    for (const key of ['activeGateway', 'status', 'readWork', 'setFolderChats']) delete mockGate[key];
  });

  it('keeps today’s words on a Gate that cannot read PC work', async () => {
    Object.assign(mockGate, { activeGateway: { id: 'gw-a' }, status: 'connected', readWork: async () => null });
    const renderer = await openFolders();
    expect(painted(renderer)).toContain('Adding one gives no Bot access to it.');
    expect(switches(renderer)).toHaveLength(0);
    act(() => renderer.unmount());
  });

  it('offers the switch, off until turned on', async () => {
    const setFolderChats = jest.fn(async () => undefined);
    Object.assign(mockGate, {
      activeGateway: { id: 'gw-a' }, status: 'connected', setFolderChats,
      readWork: async () => ({ chats: [], folders: [], missing: [] }),
    });
    const renderer = await openFolders();
    expect(painted(renderer)).toContain('A Bot can work in one only when you switch it on.');
    expect(switches(renderer)[0].props.value).toBe(false);
    await act(async () => {
      switches(renderer)[0].props.onValueChange(true);
      await flush();
    });
    expect(setFolderChats).toHaveBeenCalledWith('reckon', true);
    expect(switches(renderer)[0].props.value).toBe(true);
    act(() => renderer.unmount());
  });
});

it('offers to send a file only to a Gate that takes one', async () => {
  const labels = (renderer: ReactTestRenderer) => JSON.stringify(renderer.toJSON());
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(createElement(FilesSection)); });
  expect(labels(renderer)).not.toContain('Send to PC');
  await act(async () => renderer.unmount());
  mockGate.activeManifest = { endpoints: { folderUpload: '/v1/folders/{id}/files' } };
  await act(async () => { renderer = create(createElement(FilesSection)); });
  expect(labels(renderer)).toContain('Send to PC');
  await act(async () => renderer.unmount());
  delete mockGate.activeManifest;
});
