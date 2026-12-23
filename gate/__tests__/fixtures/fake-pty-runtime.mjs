// A pty and a screen with no process behind them, shaped like the two optional
// packages, so the shell's rules can be tested on any machine.

class FakeTerminal {
  constructor({ cols, rows }) {
    this.cols = cols;
    this.rows = rows;
    this.text = '';
    const terminal = this;
    this.buffer = {
      active: {
        viewportY: 0,
        cursorX: 0,
        cursorY: 0,
        type: 'normal',
        getLine(y) {
          const row = terminal.text.split('\n')[y];
          if (row === undefined) return undefined;
          return { getCell: (x) => (x < row.length ? cell(row[x]) : undefined) };
        },
      },
    };
  }

  write(data, done) {
    this.text += data;
    done?.();
  }

  resize(cols, rows) {
    this.cols = cols;
    this.rows = rows;
  }

  dispose() {}
}

function cell(ch) {
  const no = () => false;
  const yes = () => true;
  return {
    getWidth: () => 1,
    getChars: () => ch,
    isFgDefault: yes,
    isBgDefault: yes,
    getFgColor: () => 0,
    getBgColor: () => 0,
    isFgRGB: no,
    isBgRGB: no,
    isBold: no,
    isDim: no,
    isItalic: no,
    isUnderline: no,
    isStrikethrough: no,
    isInverse: no,
  };
}

/** `children` holds every spawned process, oldest first. */
export function fakePtyRuntime() {
  const children = [];
  const pty = {
    spawn() {
      let onData = () => {};
      let onExit = () => {};
      const child = {
        written: [],
        killed: false,
        onData(listener) { onData = listener; },
        onExit(listener) { onExit = listener; },
        write(data) { child.written.push(data); },
        resize() {},
        kill() { child.killed = true; },
        /** What the program prints. */
        print(data) { onData(data); },
        exit(exitCode) { onExit({ exitCode }); },
      };
      children.push(child);
      return child;
    },
  };
  return { pty, Terminal: FakeTerminal, children };
}

/**
 * Timers for the long wait only. The frame timers are a few milliseconds and
 * stay real, so the screen still draws while the half hour is stepped by hand.
 */
export function manualWaitTimers() {
  let now = 0;
  const pending = new Set();
  return {
    pending,
    setTimer(fn, ms) {
      if (ms < 60_000) return setTimeout(fn, ms);
      const timer = { fn, due: now + ms, unrefed: false, unref() { timer.unrefed = true; } };
      pending.add(timer);
      return timer;
    },
    clearTimer(timer) {
      if (!pending.delete(timer)) clearTimeout(timer);
    },
    advance(ms) {
      now += ms;
      for (const timer of [...pending]) {
        if (timer.due <= now && pending.delete(timer)) timer.fn();
      }
    },
  };
}
