import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { TerminalFull } from '@/components/tools/terminal-full';
import { TerminalStrip } from '@/components/tools/terminal-strip';
import { ShellProvider, useShell } from '@/context/shell-provider';
import { useGateway } from '@/context/gateway-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { installStreamingFetch, resetStreamingFetchForTests } from '@/lib/net/streaming-fetch';
import * as client from '@/lib/terminal/client';
import { haptics } from '@/lib/haptics';
import { createShellSession, type ShellLink } from '@/lib/terminal/shell-session';

jest.mock('@/context/gateway-provider', () => ({ useGateway: jest.fn() }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: jest.fn(() => true) }));
jest.mock('@/components/nav/tab-bar', () => ({ TabBar: () => null }));
jest.mock('react-native-reanimated', () => ({
  useReducedMotion: () => true, Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({}) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn() }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, top: 0 }) }));
jest.mock('@/components/ui', () => ({
  Button: 'Button',
  Card: 'Card',
  Chip: 'Chip', ConfirmSheet: 'ConfirmSheet',
  Icon: 'Icon',
  EmptyState: 'EmptyState',
  ErrorCard: 'ErrorCard',
  AppHeader: 'AppHeader',
  PageTitle: 'PageTitle',
  Screen: 'Screen',
  Text: 'Text',
  TextField: 'TextField',
}));

jest.mock('@/components/ui/BaseSheet', () => ({ useKeyboardHeight: () => 0 }));
jest.mock('@/components/terminal/terminal-output', () => ({ TerminalOutput: 'TerminalOutput' }));
jest.mock('@/components/terminal/command-log-sheet', () => ({ CommandLogSheet: 'CommandLogSheet' }));
jest.mock('@/components/terminal/command-result-view', () => ({ CommandResultView: 'CommandResultView' }));
jest.mock('@/components/gateway/gateway-command-panel', () => ({ GatewayCommandPanel: 'GatewayCommandPanel' }));
jest.mock('@/components/chat/chat-empty-state', () => ({ ChatEmptyState: 'ChatEmptyState' }));
jest.mock('@/components/layout/ComposerKeyboardLift', () => ({ ComposerKeyboardLift: 'ComposerKeyboardLift' }));
jest.mock('@/components/connection-badge', () => ({
  PulsingDot: 'PulsingDot',
  statusColor: () => '#fff',
  statusLabel: () => 'connected',
}));
jest.mock('@/components/nav/drawer-menu-button', () => ({ DrawerMenuButton: 'DrawerMenuButton' }));
jest.mock('@/lib/motion/ambient-parallax', () => ({
  useAmbientParallaxScroll: () => ({ parallaxY: { value: 0 }, onScroll: jest.fn() }),
}));
jest.mock('@/lib/motion/screen-edges', () => ({ screenEdgesFor: () => ['top'] }));

const SIZE = { cols: 80, rows: 24 };
const ENDED = 'The last shell ended while you were away.';

type Handlers = Parameters<typeof client.openTerminalSession>[1];

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

function fakeSession(sid: string, mode: 'pty' | 'line' = 'pty') {
  return { sid, mode, close: jest.fn(), end: jest.fn(async () => undefined) };
}

/** The client's calls, recorded; each open takes the next queued answer or a new shell. */
function fakeClient() {
  const opened: { handlers: Handlers; options: unknown; session?: ReturnType<typeof fakeSession> }[] = [];
  const answers: Promise<ReturnType<typeof fakeSession>>[] = [];
  const api = {
    open: jest.fn((_url: string, handlers: Handlers, _token: string | undefined, options: unknown) => {
      const call: (typeof opened)[number] = { handlers, options };
      opened.push(call);
      const answer = answers.shift() ?? Promise.resolve(fakeSession(`sid-${opened.length}`));
      return answer.then((session) => (call.session = session));
    }),
    list: jest.fn(async (): Promise<client.TerminalSessionInfo[]> => []),
    close: jest.fn(async () => undefined),
    send: jest.fn(async (_url: string, _sid: string, _data: string) => undefined),
    resize: jest.fn(async () => undefined),
    history: jest.fn(async () => []),
  };
  return { api, opened, answers };
}

function fakeLink(patch: Partial<ShellLink> = {}) {
  let value: ShellLink = { url: 'ws://pc:8760', token: 't', connected: true, foreground: true, waitable: true, ...patch };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next: Partial<ShellLink>) => {
      value = { ...value, ...next };
      for (const listener of listeners) listener();
    },
  };
}

function setup(patch: Partial<ShellLink> = {}) {
  const fake = fakeClient();
  const link = fakeLink(patch);
  const store = createShellSession({ gatewayId: 'gw-1', link, client: fake.api as never });
  return { ...fake, link, store };
}

const listed = (sid: string, startedAt = 1): client.TerminalSessionInfo => ({ sid, title: '', cols: 80, rows: 24, startedAt, attached: false });

const unknownSession = () => Object.assign(new Error('unknown terminal session "sid-1"'), { code: 'unknown_session' });

describe('the shell above the screens', () => {
  let renderer: ReactTestRenderer | undefined;

  const gatewayState = (id: string, status = 'connected') => {
    jest.mocked(useGateway).mockReturnValue({
      activeGateway: { id, url: `ws://${id}:8760`, token: 't', name: id },
      status,
      activeManifest: { endpoints: { terminalSessions: '/v1/terminal/sessions' } },
    } as never);
  };

  afterEach(async () => {
    if (renderer) await act(async () => { renderer!.unmount(); });
    renderer = undefined;
    jest.restoreAllMocks();
  });

  let shell: ReturnType<typeof useShell>;
  function Page() {
    shell = useShell();
    return null;
  }
  const tree = (page: boolean) => createElement(ShellProvider, null, page ? createElement(Page) : null);

  test('leaving the page, the tab or the full screen keeps the same shell', async () => {
    const session = fakeSession('sid-1');
    const open = jest.spyOn(client, 'openTerminalSession').mockResolvedValue(session);
    jest.spyOn(client, 'listTerminalSessions').mockResolvedValue([]);
    jest.mocked(useAppForeground).mockReturnValue(true);
    gatewayState('gw-1');

    await act(async () => { renderer = create(tree(true)); });
    await act(async () => { await shell.open(SIZE); });
    await act(async () => { renderer!.update(tree(false)); });
    await act(async () => { renderer!.update(tree(true)); });
    await act(async () => { await shell.open(SIZE); });

    expect(open).toHaveBeenCalledTimes(1);
    expect(shell.phase).toBe('live');
    expect(session.close).not.toHaveBeenCalled();
    expect(session.end).not.toHaveBeenCalled();
  });

  test('switching Gate shows none of the old shell and sends it no keys', async () => {
    const first = fakeSession('old');
    const late = deferred<ReturnType<typeof fakeSession>>();
    const handlers: Handlers[] = [];
    const open = jest.spyOn(client, 'openTerminalSession').mockImplementation(async (_url, given) => {
      handlers.push(given);
      return handlers.length === 1 ? first : late.promise;
    });
    const send = jest.spyOn(client, 'sendTerminalInput').mockResolvedValue(undefined);
    jest.spyOn(client, 'listTerminalSessions').mockResolvedValue([]);
    gatewayState('gw-1');

    await act(async () => { renderer = create(tree(true)); });
    await act(async () => { await shell.open(SIZE); });
    await act(async () => {
      handlers[0].onScreen?.({ cols: 80, rows: 24, cursor: { x: 0, y: 0, visible: true }, full: true, lines: [{ y: 0, runs: [{ t: 'secret' }] }] });
    });

    gatewayState('gw-2');
    await act(async () => { renderer!.update(tree(true)); });
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(first.end).not.toHaveBeenCalled();
    expect(shell.gatewayId).toBe('gw-2');
    expect(shell.phase).toBe('none');
    expect(shell.screen.lines.flat()).toEqual([]);
    await act(async () => { await shell.send('ls\r'); });
    expect(send).not.toHaveBeenCalled();

    // gw-2's open is still on the way when the person moves on to gw-3.
    let pending!: Promise<void>;
    await act(async () => { pending = shell.open(SIZE); });
    gatewayState('gw-3');
    await act(async () => { renderer!.update(tree(true)); });
    const second = fakeSession('second');
    await act(async () => { late.resolve(second); await pending; });
    await act(async () => { handlers[1].onOutput('from gw-2\n'); });

    expect(open).toHaveBeenCalledTimes(2);
    expect(second.close).toHaveBeenCalledTimes(1);
    expect(shell.phase).toBe('none');
    expect(shell.lines).toEqual([]);
    await act(async () => { await shell.send('ls\r'); });
    expect(send).not.toHaveBeenCalled();
  });

  test('a temporary reconnect is not a Gate switch', async () => {
    const session = fakeSession('sid-1');
    jest.spyOn(client, 'openTerminalSession').mockResolvedValue(session);
    jest.spyOn(client, 'listTerminalSessions').mockResolvedValue([]);
    gatewayState('gw-1');
    await act(async () => { renderer = create(tree(true)); });
    await act(async () => { await shell.open(SIZE); });

    jest.mocked(useGateway).mockReturnValue({ activeGateway: null, status: 'reconnecting', activeManifest: null } as never);
    await act(async () => { renderer!.update(tree(true)); });
    gatewayState('gw-1');
    await act(async () => { renderer!.update(tree(true)); });

    expect(shell.phase).toBe('live');
    expect(session.close).not.toHaveBeenCalled();
  });

  test('a dropped stream comes back to the same shell', async () => {
    const { store, link, opened } = setup();
    await store.open(SIZE);
    expect(opened[0].options).toEqual({ pty: SIZE, wait: true });

    link.set({ connected: false });
    opened[0].handlers.onClose();
    expect(store.getState().phase).toBe('waiting');
    expect(store.getState().error).toBe('Terminal stream closed');
    expect(opened).toHaveLength(1);

    link.set({ connected: true });
    await flush();
    expect(opened[1].options).toEqual({ pty: SIZE, wait: true, sid: 'sid-1' });
    expect(store.getState().phase).toBe('live');

    // And again, when it is the app that comes back to the front. Nothing is
    // tried while it is in the background.
    link.set({ foreground: false });
    opened[1].handlers.onError('socket closed');
    link.set({ connected: false });
    link.set({ connected: true });
    await flush();
    expect(opened).toHaveLength(2);
    link.set({ foreground: true });
    await flush();
    expect(opened[2].options).toEqual({ pty: SIZE, wait: true, sid: 'sid-2' });
  });

  test('a failed return is tried once and keeps its reason', async () => {
    const { store, link, opened, answers } = setup();
    await store.open(SIZE);
    opened[0].handlers.onClose();
    const failure = Promise.reject(new Error('Network request failed'));
    failure.catch(() => undefined);
    answers.push(failure as never);
    link.set({ connected: false });
    link.set({ connected: true });
    await flush();

    expect(opened).toHaveLength(2);
    expect(store.getState()).toMatchObject({ phase: 'waiting', error: 'Network request failed' });
    expect(store.getState().endedNote).toBeUndefined();
  });

  test('a shell another stream took waits to be asked for', async () => {
    const { store, link, opened } = setup();
    await store.open(SIZE);
    opened[0].handlers.onDetached?.();

    expect(store.getState()).toMatchObject({ phase: 'waiting' });
    expect(store.getState().error).toBeUndefined();
    link.set({ connected: false });
    link.set({ connected: true });
    await flush();
    expect(opened).toHaveLength(1);

    await store.open(SIZE);
    expect(opened[1].options).toEqual({ pty: SIZE, wait: true, sid: 'sid-1' });
  });

  test('a new app start finds the shell it left', async () => {
    const { store, link, api, opened } = setup({ connected: false });
    api.list.mockResolvedValue([listed('older', 1), listed('left', 2)]);
    link.set({ connected: true });
    await flush();

    expect(api.list).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('waiting');
    expect(opened).toHaveLength(0);

    await store.open(SIZE);
    expect(opened[0].options).toEqual({ pty: SIZE, wait: true, sid: 'left' });
  });

  test('a shell opened before the list answers is not opened twice', async () => {
    const { store, link, api, opened } = setup({ connected: false });
    api.list.mockResolvedValue([listed('left')]);
    link.set({ connected: true });
    await store.open(SIZE);

    expect(opened).toHaveLength(1);
    expect(opened[0].options).toEqual({ pty: SIZE, wait: true, sid: 'left' });
  });

  test('a shell that ended while away says so once', async () => {
    const { store, link, opened, answers } = setup();
    await store.open(SIZE);
    opened[0].handlers.onClose();
    const gone = Promise.reject(unknownSession());
    gone.catch(() => undefined);
    answers.push(gone as never);
    link.set({ connected: false });
    link.set({ connected: true });
    await flush();

    expect(store.getState()).toMatchObject({ phase: 'none', endedNote: ENDED });
    expect(store.getState().error).toBeUndefined();
    link.set({ connected: false });
    link.set({ connected: true });
    await flush();
    expect(opened).toHaveLength(2);

    await store.open(SIZE);
    expect(opened[2].options).toEqual({ pty: SIZE, wait: true });
    expect(store.getState().endedNote).toBeUndefined();
  });

  test('two taps while opening open one shell', async () => {
    const { store, opened } = setup();
    await Promise.all([store.open(SIZE), store.open(SIZE)]);

    expect(opened).toHaveLength(1);
  });

  test('end() ends it on the PC', async () => {
    const { store, opened } = setup();
    await store.open(SIZE);
    await store.end();

    expect(opened[0].session!.end).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('none');
    await store.open(SIZE);
    expect(opened[1].options).toEqual({ pty: SIZE, wait: true });
  });

  test('End waits for pending discovery and closes the shell it finds', async () => {
    const pending = deferred<client.TerminalSessionInfo[]>();
    const { store, api, link } = setup({connected:false});
    api.list.mockReturnValueOnce(pending.promise);
    link.set({connected:true});
    const opening = store.open(SIZE);
    const ending = store.end();
    pending.resolve([listed('waiting')]);
    await Promise.all([opening, ending]);
    expect(store.getState().phase).toBe('none');
    expect(api.close).toHaveBeenCalled();
    expect(api.open).not.toHaveBeenCalled();
  });

  test('end() ends a shell it has found but not joined', async () => {
    const { store, link, api, opened } = setup({ connected: false });
    api.list.mockResolvedValue([listed('left')]);
    link.set({ connected: true });
    await flush();
    await store.end();

    expect(api.close).toHaveBeenCalledWith('ws://pc:8760', 'left', 't');
    expect(store.getState().phase).toBe('none');
    expect(opened).toHaveLength(0);
  });

  test('end() while opening ends the shell that arrives', async () => {
    const { store, answers } = setup();
    const late = deferred<ReturnType<typeof fakeSession>>();
    answers.push(late.promise);
    const opening = store.open(SIZE);
    await flush();
    await store.end();
    const session = fakeSession('late');
    late.resolve(session);
    await opening;

    expect(session.end).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('none');
  });

  test('end() offline is refused with a reason', async () => {
    const { store, link, opened } = setup();
    await store.open(SIZE);
    link.set({ connected: false });
    await store.end();

    expect(opened[0].session!.end).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ phase: 'live', error: 'Not connected to this PC.' });
  });

  test('leave() does not end it', async () => {
    const { store, opened } = setup();
    await store.open(SIZE);
    store.leave();

    expect(opened[0].session!.close).toHaveBeenCalledTimes(1);
    expect(opened[0].session!.end).not.toHaveBeenCalled();
  });

  test('an older Gate still gets a shell', async () => {
    const { store, link, api, opened } = setup({ waitable: false });
    await store.open(SIZE);

    expect(api.list).not.toHaveBeenCalled();
    expect(opened[0].options).toEqual({ pty: SIZE });
    expect(store.getState().phase).toBe('live');

    // Its stream is its life: a drop is the end, and the next open is new.
    opened[0].handlers.onClose();
    expect(store.getState()).toMatchObject({ phase: 'failed', error: 'Terminal stream closed' });
    link.set({ connected: false });
    link.set({ connected: true });
    await flush();
    expect(opened).toHaveLength(1);
    await store.open(SIZE);
    expect(opened[1].options).toEqual({ pty: SIZE });
  });

  test('keys typed while a send is in flight go out in order', async () => {
    const { store, api } = setup();
    await store.open(SIZE);
    const first = deferred<undefined>();
    api.send.mockReturnValueOnce(first.promise);

    const sends = [store.send('a'), store.send('b'), store.send('c')];
    expect(api.send.mock.calls.map((call) => call[2])).toEqual(['a','b','c']);
    first.resolve(undefined);

    await expect(Promise.all(sends)).resolves.toEqual([true, true, true]);
    expect(api.send.mock.calls.map((call) => call[2])).toEqual(['a', 'b', 'c']);
  });

  test('a failed send keeps the shell; a 404 lets it go', async () => {
    const { store, api, opened } = setup();
    await store.open(SIZE);
    api.send.mockRejectedValueOnce(new Error('Terminal input failed (500)'));
    await expect(store.send('a')).resolves.toBe(false);
    expect(store.getState()).toMatchObject({ phase: 'live', keysLost: true });
    expect(store.getState().error).toBeUndefined();
    store.dismiss();
    expect(store.getState().keysLost).toBe(false);

    api.send.mockRejectedValueOnce(new Error('Terminal input failed (404)'));
    await expect(store.send('b')).resolves.toBe(false);
    expect(store.getState().phase).toBe('failed');
    await store.open(SIZE);
    expect(opened[1].options).toEqual({ pty: SIZE, wait: true });
  });

  test('lost keys do not drop the stream', async () => {
    const { store, api, opened } = setup();
    await store.open(SIZE);
    api.send.mockRejectedValueOnce(new Error('Terminal input failed (500)'));
    await store.send('a');
    await store.open(SIZE);

    expect(opened[0].session!.close).not.toHaveBeenCalled();
    expect(opened).toHaveLength(1);
  });

  test('lost keys stay said across a rejoin, and are said when the send fails after the stream went', async () => {
    const { store, api, opened, link } = setup();
    await store.open(SIZE);
    const late = deferred<undefined>();
    api.send.mockReturnValueOnce(late.promise);
    const sent = store.send('git sta');
    opened[0].handlers.onError('gone');
    expect(store.getState().phase).toBe('waiting');
    late.reject(new Error('Network request failed'));
    await expect(sent).resolves.toBe(false);
    expect(store.getState().keysLost).toBe(true);

    link.set({ connected: false });
    link.set({ connected: true });
    await flush();
    expect(opened).toHaveLength(2);
    expect(store.getState()).toMatchObject({ phase: 'live', keysLost: true });
  });

  test('a new shell has no lost keys, and a send from the old one says nothing', async () => {
    const { store, api, opened } = setup();
    await store.open(SIZE);
    api.send.mockRejectedValueOnce(new Error('Terminal input failed (500)'));
    await store.send('a');
    const late = deferred<undefined>();
    api.send.mockReturnValueOnce(late.promise);
    const sent = store.send('b');
    opened[0].handlers.onExit!(0);
    await store.open(SIZE);
    expect(store.getState().keysLost).toBe(false);
    late.reject(new Error('Network request failed'));
    await sent;
    expect(store.getState().keysLost).toBe(false);
  });

  test('while keys are lost a line end is not sent, everything else is', async () => {
    const warning = jest.spyOn(haptics, 'warning').mockImplementation(async () => {});
    const { store, api } = setup();
    await store.open(SIZE);
    api.send.mockRejectedValueOnce(new Error('Terminal input not sent: too much typed text is waiting for the PC'));
    await store.send('x'.repeat(40000));
    expect(store.getState().keysLost).toBe(true);
    api.send.mockClear();
    for (const held of ['\r', '\n', 'rm -r x\n', 'a\rb']) await expect(store.send(held)).resolves.toBe(false);
    expect(api.send).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(4);
    const free = ['a', '\x7f', '\x03', '\x1b[A'];
    for (const key of free) await expect(store.send(key)).resolves.toBe(true);
    expect(api.send.mock.calls.map((call) => call[2])).toEqual(free);
    store.dismiss();
    await expect(store.send('\r')).resolves.toBe(true);
    warning.mockRestore();
  });

  test('an exit is printed and the next open is a new shell', async () => {
    const { store, opened } = setup();
    await store.open(SIZE);
    opened[0].handlers.onExit(3);

    expect(store.getState().phase).toBe('none');
    expect(store.getState().lines.map((line) => line.text).join('\n')).toContain('[exit 3]');
    await store.open(SIZE);
    expect(opened[1].options).toEqual({ pty: SIZE, wait: true });
  });
});

describe('the client, with a shell that waits', () => {
  const realFetch = globalThis.fetch;
  const handlers = () => ({ onOutput: jest.fn(), onError: jest.fn(), onExit: jest.fn(), onClose: jest.fn(), onDetached: jest.fn() });

  afterEach(() => {
    (globalThis as { fetch: unknown }).fetch = realFetch;
    resetStreamingFetchForTests();
  });

  function stream(frames: string[], close = false) {
    const urls: string[] = [];
    installStreamingFetch((async (url: string) => {
      urls.push(url);
      const body = new ReadableStream({
        start(controller) {
          for (const frame of frames) controller.enqueue(new TextEncoder().encode(frame));
          if (close) controller.close();
        },
      });
      return { ok: true, status: 200, body } as unknown as Response;
    }) as unknown as typeof globalThis.fetch);
    return urls;
  }

  const hello = 'event: session\ndata: {"sid":"s 1","mode":"pty","cols":80,"rows":24}\n\n';

  function posts(status = 200) {
    const fetchMock = jest.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 300, status, json: async () => ({ sessions: [listed('a')] }) }));
    (globalThis as { fetch: unknown }).fetch = fetchMock;
    return fetchMock;
  }

  test('asks to wait, names the shell it wants, and ends it with /close', async () => {
    const urls = stream([hello]);
    const fetchMock = posts();
    const session = await client.openTerminalSession('ws://pc:8760', handlers(), 't', { pty: SIZE, wait: true, sid: 's 1' });
    expect(urls[0]).toBe('http://pc:8760/v1/terminal/stream?mode=pty&cols=80&rows=24&wait=1&sid=s%201');

    await session.end();
    expect(fetchMock.mock.calls[0][0]).toBe('http://pc:8760/v1/terminal/close');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: '{"sid":"s 1"}' });
  });

  test('without wait, end() only closes the stream', async () => {
    stream([hello]);
    const fetchMock = posts();
    const session = await client.openTerminalSession('ws://pc:8760', handlers(), 't', { pty: SIZE });
    await session.end();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('a shell the Gate no longer has is refused by its code, at once', async () => {
    stream(['event: session\ndata: {"error":"unknown terminal session \\"x\\"","code":"unknown_session"}\n\n'], true);

    await expect(client.openTerminalSession('ws://pc:8760', handlers(), 't', { pty: SIZE, wait: true, sid: 'x' }))
      .rejects.toMatchObject({ code: 'unknown_session', message: 'unknown terminal session "x"' });
  });

  test('detached is told apart from a closed stream', async () => {
    stream([hello, 'event: detached\ndata: {}\n\n'], true);
    const given = handlers();
    const session = await client.openTerminalSession('ws://pc:8760', given, 't', { pty: SIZE, wait: true });
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
    session.close();

    expect(given.onDetached).toHaveBeenCalledTimes(1);
    expect(given.onClose).not.toHaveBeenCalled();
    expect(given.onOutput).not.toHaveBeenCalled();
  });

  test('lists the shells waiting on the PC', async () => {
    const fetchMock = posts();

    await expect(client.listTerminalSessions('ws://pc:8760', 't')).resolves.toEqual([listed('a')]);
    expect(fetchMock.mock.calls[0][0]).toBe('http://pc:8760/v1/terminal/sessions');
  });
});

// Stand-in host names for the mocked UI primitives, cast for findAllByType.
const TEXT_FIELD = 'TextField' as ElementType;
const BUTTON = 'Button' as ElementType;
const ERROR_CARD = 'ErrorCard' as ElementType;
  const STRIP = TerminalStrip;


describe('the Tools page on the shared shell', () => {
  let renderer: ReactTestRenderer;
  let handlers: Handlers[];
  let open: jest.SpyInstance;
  let visible = false;
  const tree = () => createElement(ShellProvider, null, visible ? createElement(TerminalFull, {
    from:{x:0,y:0,width:300,height:100}, onClose:()=>{},
  }) : null);

  const gatewayState = (status: string) => {
    jest.mocked(useGateway).mockReturnValue({
      activeGateway: { id: 'gw-1', url: 'ws://pc:8760', token: 't', name: 'PC' },
      status,
      statusDetail: null,
      settings: {},
      retryAutoConnect: jest.fn(),
      gatewayRequest: jest.fn(),
      runAgentCommand: jest.fn(),
      activeManifest: { endpoints: { terminalSessions: '/v1/terminal/sessions' } },
      capabilitySnapshot: { status: 'fresh', groups: [{ id: 'terminal', status: 'ready' }], methods: {} },
    } as never);
  };
  const to = async (status: string) => {
    gatewayState(status);
    await act(async () => { renderer.update(tree()); });
  };
  const pick = async (mode: string) => {
    visible = mode === 'shell';
    await act(async () => { renderer.update(tree()); });
  };

  beforeEach(async () => {
    visible = false;
    handlers = [];
    open = jest.spyOn(client, 'openTerminalSession').mockImplementation(async (_url, given) => {
      handlers.push(given);
      return fakeSession('sid-1', 'line');
    });
    jest.spyOn(client, 'listTerminalSessions').mockResolvedValue([]);
    gatewayState('connected');
    await act(async () => { renderer = create(tree()); });
  });

  afterEach(async () => {
    await act(async () => { renderer.unmount(); });
    jest.restoreAllMocks();
  });

  test('the idle page starts no shell', () => { expect(open).not.toHaveBeenCalled(); });

  test('choosing Shell again keeps the shell it has', async () => {
    await pick('shell');
    await pick('rpc');
    await pick('shell');

    expect(open).toHaveBeenCalledTimes(1);
  });

  test('a failed send restores the input text', async () => {
    jest.spyOn(client, 'sendTerminalInput').mockRejectedValue(new Error('Terminal input failed (500)'));
    await pick('shell');
    await act(async () => { renderer.root.findAllByType(TEXT_FIELD)[0].props.onChangeText('ls -la'); });
    const send = renderer.root.findAllByType(BUTTON).find((button) => button.props.label === 'Send')!;
    await act(async () => { await send.props.onPress(); });

    expect(renderer.root.findAllByType(TEXT_FIELD)[0].props.value).toBe('ls -la');
    expect(renderer.root.findAll((node) => node.props.children === 'Some keys didn’t reach the PC. Check the line before you press Enter.').length).toBeGreaterThan(0);
    expect(renderer.root.findAllByType(ERROR_CARD)).toHaveLength(0);
  });

  test('a shell that failed is opened again when the Gate is back', async () => {
    await pick('shell');
    await act(async () => { handlers[0].onClose(); });
    expect(renderer.root.findByType(STRIP).props.text).toContain('Terminal stream closed');
    await to('reconnecting');
    await to('connected');

    expect(open).toHaveBeenCalledTimes(2);
  });

  test('an ended shell is said before a new one is opened', async () => {
    open.mockReset().mockImplementation(async (_url, given) => {
      handlers.push(given);
      return fakeSession('sid-1');
    });
    await pick('shell');
    await pick('rpc');
    await act(async () => { handlers[0].onClose(); });
    open.mockRejectedValueOnce(unknownSession());
    await to('reconnecting');
    await to('connected');
    await pick('shell');

    expect(open).toHaveBeenCalledTimes(2);
    const strip = renderer.root.findByType(STRIP);
    expect(strip.props).toMatchObject({ text: ENDED, action: 'New shell' });
    await act(async () => { strip.props.onPress(); });
    expect(open).toHaveBeenCalledTimes(3);
  });
});
