import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
    Text: ({ children }: { children: ReactNode }) => text(children),
    Button: ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: label, onPress, disabled }, text(label)),
    Chip: ({ label, onPress }: { label: string; onPress: () => void }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: label, onPress }, text(label)),
    ListRow: ({ title, subtitle, onPress }: { title: string; subtitle?: string; onPress?: () => void }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: title, onPress }, text(title), text(subtitle)),
    TextField: (props: Record<string, unknown>) => React.createElement(Native.View, { ...props, testID: String(props.accessibilityLabel) }),
    EmptyState: ({ title }: { title: string }) => text(title),
    ErrorCard: ({ title, cause, onRetry, retryLabel }: { title: string; cause: string; onRetry?: () => void; retryLabel?: string }) =>
      React.createElement(Native.View, null, text(title), text(cause), onRetry ? React.createElement(Native.Pressable, { accessibilityLabel: retryLabel, onPress: onRetry }) : null),
  };
});

// eslint-disable-next-line import/first
import { FilesPane } from '@/components/terminal/files-pane';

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
    expect(allText(renderer)).toContain('Folder');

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

  it('says so when the phone is not connected', () => {
    let renderer!: ReactTestRenderer;
    act(() => { renderer = create(createElement(FilesPane, { gatewayFetch: jest.fn(), connected: false })); });
    expect(allText(renderer)).toContain('Connect to your PC to see its files');
    act(() => renderer.unmount());
  });
});
