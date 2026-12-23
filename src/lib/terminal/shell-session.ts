import {
  closeTerminalSession,
  fetchTerminalHistory,
  listTerminalSessions,
  openTerminalSession,
  resizeTerminal,
  sendTerminalInput,
  type TerminalSession,
} from '@/lib/terminal/client';
import { appendTerminalChunk, type TerminalLine } from '@/lib/terminal/output';
import { applyFrame, emptyScreen, type ScreenModel, type ScreenRun } from '@/lib/terminal/screen';

/**
 * One Gate's shell, kept apart from any screen that draws it. A shell the Gate
 * can keep waiting (`wait`) outlives its stream: a drop or a new app start
 * joins it again by id. Only `end()` ends it. Nothing here is stored or logged.
 */

const ENDED_NOTE = 'The last shell ended while you were away.';
const OFFLINE = 'Not connected to this PC.';
const STREAM_CLOSED = 'Terminal stream closed';

export type ShellState = {
  /** The Gate this shell belongs to. */
  gatewayId: string | null;
  phase: 'none' | 'opening' | 'live' | 'waiting' | 'failed';
  mode: 'pty' | 'line';
  screen: ScreenModel;
  lines: TerminalLine[];
  error?: string;
  endedNote?: string;
};

/** What the store needs to know about its Gate, and hear changes of. */
export type ShellLink = {
  url: string;
  token?: string;
  connected: boolean;
  /** The app is in front. */
  foreground: boolean;
  /** The Gate lists its waiting shells; an older one does not. */
  waitable: boolean;
};

// Called through, not copied, so a test's stand-in for the client module is used.
const realClient = {
  open: (...args: Parameters<typeof openTerminalSession>) => openTerminalSession(...args),
  list: (...args: Parameters<typeof listTerminalSessions>) => listTerminalSessions(...args),
  close: (...args: Parameters<typeof closeTerminalSession>) => closeTerminalSession(...args),
  send: (...args: Parameters<typeof sendTerminalInput>) => sendTerminalInput(...args),
  resize: (...args: Parameters<typeof resizeTerminal>) => resizeTerminal(...args),
  history: (...args: Parameters<typeof fetchTerminalHistory>) => fetchTerminalHistory(...args),
};

export type ShellDeps = {
  gatewayId: string | null;
  link: { get: () => ShellLink; subscribe: (listener: () => void) => () => void };
  client?: typeof realClient;
};

type Size = { cols: number; rows: number };

export type ShellSession = {
  getState: () => ShellState;
  subscribe: (listener: () => void) => () => void;
  /** Open a shell, or join the one that is waiting. */
  open: (size: Size) => Promise<void>;
  /** Raw input. False when it did not reach the PC. */
  send: (keys: string) => Promise<boolean>;
  resize: (cols: number, rows: number) => void;
  end: () => Promise<void>;
  /** Drop the stream without ending the shell. The store is finished after. */
  leave: () => void;
  history: () => Promise<ScreenRun[][]>;
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createShellSession({ gatewayId, link, client = realClient }: ShellDeps): ShellSession {
  let state: ShellState = { gatewayId, phase: 'none', mode: 'line', screen: emptyScreen(), lines: [] };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<ShellState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  let session: TerminalSession | null = null;
  /** The id of a shell that waits on the PC, joined or not. */
  let sid: string | null = null;
  /** The shell was lost rather than given up, so a return takes it back. */
  let comeBack = false;
  let looked = false;
  let looking: Promise<void> | null = null;
  let pending: Promise<void> | null = null;
  // Every open, end and leave takes a new turn; an older answer writes nothing.
  let turn = 0;
  let endedThrough = 0;
  let ending = false;
  let lostWhileEnding: string | undefined;
  let left = false;
  let size: Size = { cols: 80, rows: 24 };

  // Keystrokes typed while one send is on the wire go out together in the next,
  // so fast typing never fills the input queue and order is kept.
  let keys = '';
  let waiting: ((sent: boolean) => void)[] = [];
  let sending = false;

  const dropKeys = () => {
    keys = '';
    for (const resolve of waiting.splice(0)) resolve(false);
  };

  /** Let go of the stream. The caller says what state that leaves. */
  const detach = () => {
    const stream = session;
    session = null;
    dropKeys();
    stream?.close();
  };

  /** The stream went away and nobody asked it to. */
  const lost = (reason: string) => {
    if (ending) {
      lostWhileEnding = reason;
      return;
    }
    detach();
    comeBack = sid !== null;
    set({ phase: sid ? 'waiting' : 'failed', error: reason });
  };

  const taken = () => {
    detach();
    comeBack = false;
    set({ phase: 'waiting', error: undefined });
  };

  const exited = () => {
    detach();
    sid = null;
    comeBack = false;
    set({ phase: 'none' });
  };

  const fresh = (next: Size) => ({ screen: emptyScreen(next.cols, next.rows), lines: [], mode: 'line' as const });

  /** Ask the Gate, once per store, for a shell left from before. */
  const look = (): Promise<void> => {
    const { url, token } = link.get();
    looking ??= client
      .list(url, token)
      .then((shells) => {
        if (left || sid || session) return;
        looked = true;
        const newest = [...shells].sort((a, b) => b.startedAt - a.startedAt)[0];
        if (!newest) return;
        sid = newest.sid;
        set({ mode: 'pty', ...(state.phase === 'none' ? { phase: 'waiting' } : {}) });
      })
      // Not knowing is not "none": the next return asks again.
      .catch(() => undefined)
      .finally(() => {
        looking = null;
      });
    return looking;
  };

  const connect = async (mine: number) => {
    const { url, token, waitable } = link.get();
    const joining = sid;
    const asked = size;
    const current = () => mine === turn;
    let adopted = false;
    // What happened to the stream before the session was in hand.
    let early: (() => void) | undefined;
    const when = (change: () => void) => {
      if (!current()) return;
      if (adopted) change();
      else early = change;
    };
    if (!joining) set(fresh(asked));
    try {
      const opened = await client.open(
        url,
        {
          onOutput: (chunk) => {
            if (current()) set({ lines: appendTerminalChunk(state.lines, chunk) });
          },
          onScreen: (frame) => {
            if (current()) set({ screen: applyFrame(state.screen, frame) });
          },
          onError: (message) => when(() => lost(message)),
          onClose: () => when(() => lost(STREAM_CLOSED)),
          onDetached: () => when(taken),
          onExit: (code) => {
            if (!current()) return;
            set({ lines: appendTerminalChunk(state.lines, `\n[exit ${code}]\n`) });
            when(exited);
          },
        },
        token,
        joining ? { pty: asked, wait: true, sid: joining } : waitable ? { pty: asked, wait: true } : { pty: asked },
      );
      if (!current()) {
        // Overtaken while on the way: end it if the person ended, else let go.
        if (mine <= endedThrough) await opened.end().catch(() => undefined);
        else opened.close();
        return;
      }
      session = opened;
      adopted = true;
      sid = (joining || waitable) && opened.mode === 'pty' ? opened.sid : null;
      comeBack = false;
      set({ phase: 'live', mode: opened.mode });
      early?.();
      // The view may have been laid out while the open was on the way.
      if (session && (size.cols !== asked.cols || size.rows !== asked.rows)) resize(size.cols, size.rows);
    } catch (error) {
      if (!current()) return;
      if (joining && (error as { code?: string }).code === 'unknown_session') {
        sid = null;
        comeBack = false;
        looked = true;
        set({ ...fresh(asked), phase: 'none', endedNote: ENDED_NOTE });
        return;
      }
      comeBack = sid !== null;
      set({ phase: sid ? 'waiting' : 'failed', error: messageOf(error) });
    }
  };

  const run = async () => {
    const mine = ++turn;
    const { connected, foreground, waitable } = link.get();
    if (!connected) {
      set({ phase: sid ? 'waiting' : 'failed', error: OFFLINE });
      return;
    }
    // A shell is never joined from the background.
    if (!foreground) return;
    detach();
    set({ phase: 'opening', error: undefined, endedNote: undefined });
    if (waitable && !sid && !looked) {
      await look();
      if (mine !== turn) return;
      if (!looked || !link.get().foreground || !link.get().connected) {
        set({ phase: sid ? 'waiting' : 'failed', error: 'Couldn’t check for a waiting shell. Try again.' });
        return;
      }
    }
    await connect(mine);
  };

  const open = (next: Size): Promise<void> => {
    size = next;
    if (left) return Promise.resolve();
    if (pending) return pending;
    // A live shell with an error is asked for again: drop its stream and rejoin.
    if (state.phase === 'live' && !state.error) return Promise.resolve();
    const opening: Promise<void> = run().finally(() => {
      if (pending === opening) pending = null;
    });
    pending = opening;
    return opening;
  };

  const flush = async () => {
    if (sending) return;
    sending = true;
    try {
      while (session && keys) {
        const stream = session;
        const data = keys;
        const callers = waiting.splice(0);
        keys = '';
        const { url, token } = link.get();
        try {
          await client.send(url, stream.sid, data, token);
          for (const resolve of callers) resolve(true);
        } catch (error) {
          for (const resolve of callers) resolve(false);
          if (session !== stream) continue;
          dropKeys();
          const message = messageOf(error);
          // A 404 means the Gate no longer knows this shell. Any other failure
          // (network blip, 500) leaves it alive.
          if (message.includes('404')) {
            detach();
            sid = null;
            comeBack = false;
            set({ phase: 'failed', error: message });
          } else {
            set({ error: message });
          }
        }
      }
    } finally {
      sending = false;
    }
  };

  const send = (data: string): Promise<boolean> => {
    if (left || ending || !link.get().connected || !session || !data) return Promise.resolve(false);
    keys += data;
    const sent = new Promise<boolean>((resolve) => waiting.push(resolve));
    void flush();
    return sent;
  };

  const resize = (cols: number, rows: number) => {
    size = { cols, rows };
    if (!session || session.mode !== 'pty') return;
    const { url, token } = link.get();
    client.resize(url, session.sid, cols, rows, token).catch(() => undefined);
  };

  const end = async () => {
    if (left || ending || (!session && !sid && !pending)) return;
    const { url, token, connected } = link.get();
    if (!connected) {
      set({ error: OFFLINE });
      return;
    }
    const stream = session;
    // A shell still on its way is ended when it arrives.
    if (!stream && pending) {
      endedThrough = turn;
      turn += 1;
      pending = null;
    }
    ending = true;
    try {
      if (stream) await stream.end();
      else if (sid) await client.close(url, sid, token);
    } catch (error) {
      ending = false;
      const reason = lostWhileEnding;
      lostWhileEnding = undefined;
      if (reason) lost(reason);
      set({ error: messageOf(error), ...(state.phase === 'opening' ? { phase: sid ? 'waiting' : 'none' } : {}) });
      return;
    }
    ending = false;
    lostWhileEnding = undefined;
    if (left) return;
    turn += 1;
    pending = null;
    session = null;
    sid = null;
    comeBack = false;
    dropKeys();
    set({ ...fresh(size), phase: 'none', error: undefined, endedNote: undefined });
  };

  // One try each time the Gate comes back within reach, never a loop.
  let reachable = false;
  const onLink = () => {
    const { connected, foreground, waitable } = link.get();
    const was = reachable;
    reachable = connected && foreground;
    if (!reachable) return;
    if (!was && comeBack && state.phase === 'waiting') void open(size);
    else if (waitable && !looked && !sid && state.phase === 'none') void look();
  };
  const unsubscribe = link.subscribe(onLink);
  onLink();

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open,
    send,
    resize,
    end,
    leave: () => {
      left = true;
      turn += 1;
      pending = null;
      unsubscribe();
      detach();
    },
    history: async () => {
      if (!session) return [];
      const { url, token } = link.get();
      return client.history(url, session.sid, token);
    },
  };
}
