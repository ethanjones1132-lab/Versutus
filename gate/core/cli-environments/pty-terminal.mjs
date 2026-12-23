import { randomUUID } from 'node:crypto';

/**
 * A real terminal for the app's Shell tab: a pseudo-terminal on the PC, with
 * the screen kept by a terminal emulator on the Gate, so full-screen programs
 * (vim, htop, less, Claude Code's own TUI) work from the phone.
 *
 * The phone does not emulate anything. The Gate sends it the visible screen
 * as rows of styled text (only the rows that changed since the last frame, a
 * few dozen times a second at most), and the phone sends back raw keystrokes
 * and its size. That keeps the app's renderer a list of lines, which is what
 * it already draws, and puts the escape-sequence work where the bytes are.
 *
 * Both pieces are optional packages (gate/package.json optionalDependencies):
 * `@lydell/node-pty` (prebuilt node-pty, no compiler needed, ConPTY on
 * Windows) and `@xterm/headless`. Without them the Shell tab keeps its line
 * mode (terminal.mjs), and the stream says which mode it opened.
 */

export const MIN_COLS = 10;
export const MAX_COLS = 400;
export const MIN_ROWS = 4;
export const MAX_ROWS = 200;
/** Rows kept above the screen for the phone to scroll back through. */
export const SCROLLBACK = 2000;
const FRAME_MS = 33;
/** How long a shell nobody is attached to is kept for the phone to come back. */
const WAIT_MS = 30 * 60 * 1000;

export function clampSize(cols, rows) {
  const c = Number.isFinite(Number(cols)) ? Math.round(Number(cols)) : 80;
  const r = Number.isFinite(Number(rows)) ? Math.round(Number(rows)) : 24;
  return {
    cols: Math.min(MAX_COLS, Math.max(MIN_COLS, c)),
    rows: Math.min(MAX_ROWS, Math.max(MIN_ROWS, r)),
  };
}

/**
 * Load the optional packages; null when either is missing, so the caller
 * falls back to line mode instead of failing.
 */
export async function loadPtyRuntime({ importImpl = (name) => import(name) } = {}) {
  try {
    const [ptyModule, xtermModule] = await Promise.all([importImpl('@lydell/node-pty'), importImpl('@xterm/headless')]);
    const pty = ptyModule.default ?? ptyModule;
    const Terminal = xtermModule.Terminal ?? xtermModule.default?.Terminal;
    if (typeof pty?.spawn !== 'function' || typeof Terminal !== 'function') return null;
    return { pty, Terminal };
  } catch {
    return null;
  }
}

function defaultShell() {
  if (process.platform === 'win32') {
    // PowerShell where it exists: it is what a Windows user opens a terminal to.
    return { command: process.env.VERSUTUS_SHELL || 'powershell.exe', args: ['-NoLogo'] };
  }
  return { command: process.env.VERSUTUS_SHELL || process.env.SHELL || '/bin/bash', args: ['-l'] };
}

/** One colour as the phone reads it: a palette index, '#rrggbb', or undefined for the default. */
function colour(cell, which) {
  const isDefault = which === 'fg' ? cell.isFgDefault() : cell.isBgDefault();
  if (isDefault) return undefined;
  const value = which === 'fg' ? cell.getFgColor() : cell.getBgColor();
  const rgb = which === 'fg' ? cell.isFgRGB() : cell.isBgRGB();
  if (rgb) return `#${value.toString(16).padStart(6, '0')}`;
  return value;
}

/**
 * One row as runs of identically styled text. A run carries only the
 * attributes it has: { t, fg?, bg?, b?, d?, i?, u?, s?, inv? }.
 */
export function serializeLine(line, cols, cell) {
  const runs = [];
  if (!line) return runs;
  let current = null;
  let key = '';
  for (let x = 0; x < cols; x += 1) {
    const c = line.getCell(x, cell);
    if (!c) break;
    const width = c.getWidth();
    if (width === 0) continue; // the second half of a wide character
    const chars = c.getChars() || ' ';
    const style = {
      fg: colour(c, 'fg'),
      bg: colour(c, 'bg'),
      b: c.isBold() ? 1 : undefined,
      d: c.isDim() ? 1 : undefined,
      i: c.isItalic() ? 1 : undefined,
      u: c.isUnderline() ? 1 : undefined,
      s: c.isStrikethrough() ? 1 : undefined,
      inv: c.isInverse() ? 1 : undefined,
    };
    const nextKey = `${style.fg}|${style.bg}|${style.b}|${style.d}|${style.i}|${style.u}|${style.s}|${style.inv}`;
    if (current && nextKey === key) {
      current.t += chars;
    } else {
      current = { t: chars };
      for (const [name, value] of Object.entries(style)) if (value !== undefined) current[name] = value;
      runs.push(current);
      key = nextKey;
    }
  }
  // Trailing unstyled blanks carry nothing the phone needs.
  const last = runs.at(-1);
  if (last && Object.keys(last).length === 1) {
    last.t = last.t.replace(/ +$/, '');
    if (!last.t) runs.pop();
  }
  return runs;
}

/**
 * @param {object} options
 * @param {{ pty, Terminal }} options.runtime  from loadPtyRuntime()
 */
export function createPtySessions({
  runtime,
  shell = defaultShell,
  cwd = process.cwd(),
  maxSessions = 8,
  frameMs = FRAME_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  waitMs = WAIT_MS,
} = {}) {
  if (!runtime) throw new Error('the terminal packages are not installed');
  const sessions = new Map();

  return {
    get size() { return sessions.size; },

    /**
     * Open a terminal. Unlike line mode it can outlive its stream: a shell
     * that is detached keeps running, and its screen, for `waitMs`. The caller
     * decides whether a closed stream detaches it or closes it.
     */
    open({ cols, rows, owner = null, onFrame, onExit }) {
      if (sessions.size >= maxSessions) throw new Error(`too many terminal sessions open (limit ${maxSessions})`);
      const size = clampSize(cols, rows);
      const { command, args } = shell();
      const term = new runtime.Terminal({ cols: size.cols, rows: size.rows, scrollback: SCROLLBACK, allowProposedApi: true });
      let child;
      try {
        child = runtime.pty.spawn(command, args, {
          name: 'xterm-256color',
          cols: size.cols,
          rows: size.rows,
          cwd,
          env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor' },
        });
      } catch (error) {
        term.dispose();
        throw new Error(`could not start ${command}: ${error.message}`);
      }
      const sid = randomUUID();
      let sent = [];
      let sentCursor = '';
      let timer = null;
      let waitTimer = null;
      // Who the frames go to; null while nobody is attached.
      let listener = { onFrame, onExit };
      const startedAt = Date.now();
      let closed = false;
      let title = '';
      const scratch = undefined;

      const frame = (full) => {
        timer = null;
        // Detached, the emulator still takes the output; attach sends it all.
        if (closed || !listener) return;
        const buffer = term.buffer.active;
        const lines = [];
        const next = [];
        for (let y = 0; y < term.rows; y += 1) {
          const runs = serializeLine(buffer.getLine(buffer.viewportY + y), term.cols, scratch);
          const text = JSON.stringify(runs);
          next.push(text);
          if (full || sent[y] !== text) lines.push({ y, runs });
        }
        const cursor = { x: buffer.cursorX, y: buffer.cursorY, visible: true };
        const cursorKey = `${cursor.x},${cursor.y}`;
        if (!full && lines.length === 0 && cursorKey === sentCursor) return;
        sent = next;
        sentCursor = cursorKey;
        listener.onFrame?.({
          ...(full ? { full: true } : {}),
          cols: term.cols,
          rows: term.rows,
          cursor,
          lines,
          ...(full && title ? { title } : {}),
          // Alternate screen: a full-screen program is drawing, so the phone
          // stops offering its own scrollback.
          alt: buffer.type === 'alternate' ? 1 : 0,
        });
      };
      const schedule = () => {
        if (timer || closed) return;
        timer = setTimer(() => frame(false), frameMs);
      };

      term.onTitleChange?.((value) => { title = String(value).slice(0, 200); });
      child.onData((data) => term.write(data, schedule));
      /** Forget the shell. The process itself is the caller's business. */
      const release = () => {
        closed = true;
        sessions.delete(sid);
        clearTimer(timer);
        clearTimer(waitTimer);
        term.dispose();
      };
      child.onExit(({ exitCode }) => {
        if (closed) return;
        // Draw what the program printed last before saying it ended.
        frame(false);
        const last = listener;
        release();
        last?.onExit?.(exitCode ?? 0);
      });

      const session = {
        sid,
        owner,
        mode: 'pty',
        get cols() { return term.cols; },
        get rows() { return term.rows; },
        get title() { return title; },
        get attached() { return listener !== null; },
        startedAt,
        /** Take the shell over. The first frame it gets is the whole screen. */
        attach(next) {
          if (closed) throw new Error('terminal session has exited');
          clearTimer(waitTimer);
          listener = next;
          setTimer(() => frame(true), 0);
        },
        detach() {
          if (closed) return;
          listener = null;
          clearTimer(waitTimer);
          waitTimer = setTimer(() => session.close(), waitMs);
          // A shell waiting for its phone must not be what keeps the Gate up.
          waitTimer?.unref?.();
        },
        write(data) {
          if (closed) throw new Error('terminal session has exited');
          child.write(String(data));
        },
        resize(nextCols, nextRows) {
          if (closed) throw new Error('terminal session has exited');
          const next = clampSize(nextCols, nextRows);
          if (next.cols === term.cols && next.rows === term.rows) return next;
          child.resize(next.cols, next.rows);
          term.resize(next.cols, next.rows);
          sent = [];
          // The phone redraws from a full frame after a size change.
          setTimer(() => frame(true), 0);
          return next;
        },
        /** Rows above the screen, oldest first, for the phone's scrollback. */
        history(limit = 500) {
          const buffer = term.buffer.active;
          const end = buffer.viewportY;
          const start = Math.max(0, end - Math.min(Number(limit) || 500, SCROLLBACK));
          const out = [];
          for (let y = start; y < end; y += 1) out.push(serializeLine(buffer.getLine(y), term.cols, scratch));
          return out;
        },
        close() {
          if (closed) return;
          try { child.kill(); } catch { /* already gone */ }
          release();
        },
      };
      sessions.set(sid, session);
      // The first frame is full, so the phone draws the prompt at once.
      setTimer(() => frame(true), 0);
      return session;
    },

    get(sid) {
      return sessions.get(sid) ?? null;
    },

    /** One caller's shells, as the phone lists them. */
    list(owner) {
      return [...sessions.values()]
        .filter((session) => session.owner === owner)
        .map(({ sid, title, cols, rows, startedAt, attached }) => ({ sid, title, cols, rows, startedAt, attached }));
    },

    closeFor(owner) {
      for (const session of [...sessions.values()]) {
        if (session.owner === owner) session.close();
      }
    },

    closeAll() {
      for (const session of [...sessions.values()]) session.close();
    },
  };
}
