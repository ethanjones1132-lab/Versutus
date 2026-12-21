import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { clampSize, createPtySessions, loadPtyRuntime, serializeLine } from '../core/cli-environments/pty-terminal.mjs';

const runtime = await loadPtyRuntime();
const real = { skip: runtime ? false : 'the optional terminal packages are not installed' };
const posix = process.platform !== 'win32';

/** Keep the latest full picture of the screen from the frames, as the phone does. */
function screenModel() {
  const model = { cols: 0, rows: 0, lines: [], cursor: null, alt: 0, frames: 0, full: 0 };
  model.apply = (frame) => {
    model.frames += 1;
    if (frame.full) { model.full += 1; model.lines = []; }
    model.cols = frame.cols;
    model.rows = frame.rows;
    model.cursor = frame.cursor;
    model.alt = frame.alt;
    for (const line of frame.lines) model.lines[line.y] = line.runs;
  };
  model.text = () => Array.from({ length: model.rows }, (_, y) => (model.lines[y] ?? []).map((run) => run.t).join(''));
  return model;
}

async function until(check, what, ms = 8_000) {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function bash() {
  return { command: '/bin/bash', args: ['--norc', '--noprofile', '-i'] };
}

test('sizes stay inside what a phone can show and a PC can run', () => {
  assert.deepEqual(clampSize(80, 24), { cols: 80, rows: 24 });
  assert.deepEqual(clampSize(2, 1), { cols: 10, rows: 4 });
  assert.deepEqual(clampSize(9999, 9999), { cols: 400, rows: 200 });
  assert.deepEqual(clampSize('abc', undefined), { cols: 80, rows: 24 });
});

test('the runtime is optional: a missing package means line mode, not a crash', async () => {
  assert.equal(await loadPtyRuntime({ importImpl: async () => { throw new Error('Cannot find package'); } }), null);
  assert.equal(await loadPtyRuntime({ importImpl: async () => ({}) }), null);
  assert.throws(() => createPtySessions({ runtime: null }), /not installed/);
});

test('a row becomes runs of identical style, with trailing blanks dropped', () => {
  const cells = [
    { ch: 'r', fg: 1, b: true }, { ch: 'e', fg: 1, b: true }, { ch: 'd', fg: 1, b: true },
    { ch: ' ' }, { ch: 'o' }, { ch: 'k' }, { ch: ' ' }, { ch: ' ' },
  ];
  const line = {
    getCell(x) {
      const c = cells[x];
      if (!c) return undefined;
      return {
        getWidth: () => 1,
        getChars: () => c.ch,
        isFgDefault: () => c.fg === undefined,
        isBgDefault: () => true,
        getFgColor: () => c.fg,
        getBgColor: () => 0,
        isFgRGB: () => false,
        isBgRGB: () => false,
        isBold: () => c.b ?? false,
        isDim: () => false,
        isItalic: () => false,
        isUnderline: () => false,
        isStrikethrough: () => false,
        isInverse: () => false,
      };
    },
  };
  assert.deepEqual(serializeLine(line, cells.length), [{ t: 'red', fg: 1, b: 1 }, { t: ' ok' }]);
  assert.deepEqual(serializeLine(null, 10), []);
});

test('a real shell draws colour, follows a resize, and ends with its exit code', { ...real, skip: real.skip || (!posix && 'posix shell test') }, async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'gate-pty-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const sessions = createPtySessions({ runtime, shell: bash, cwd });
  t.after(() => sessions.closeAll());
  const screen = screenModel();
  let exitCode = null;
  const session = sessions.open({ cols: 40, rows: 8, onFrame: screen.apply, onExit: (code) => { exitCode = code; } });
  assert.equal(session.mode, 'pty');
  await until(() => screen.full >= 1, 'first full frame');
  assert.equal(screen.cols, 40);

  session.write('PS1="$ "; printf "\\033[1;31mred\\033[0m plain\\n"\r');
  await until(() => screen.text().some((row) => row.startsWith('red plain')), 'coloured output');
  const row = screen.lines[screen.text().findIndex((text) => text.startsWith('red plain'))];
  assert.deepEqual(row[0], { t: 'red', fg: 1, b: 1 });

  assert.deepEqual(session.resize(60, 10), { cols: 60, rows: 10 });
  session.write('tput cols\r');
  await until(() => screen.cols === 60 && screen.text().includes('60'), 'new width seen by the shell');

  // A full-screen program switches to the alternate screen, and back.
  session.write('printf "\\033[?1049h"; sleep 0.3; printf "\\033[?1049l"\r');
  await until(() => screen.alt === 1, 'alternate screen');
  await until(() => screen.alt === 0, 'back to the normal screen');

  session.write('for i in $(seq 1 40); do echo line$i; done\r');
  await until(() => screen.text().some((text) => text === 'line40'), 'scrolled output');
  const history = session.history(100);
  assert.ok(history.some((runs) => runs.map((run) => run.t).join('') === 'line1'), 'line1 is in scrollback');

  session.write('exit 3\r');
  await until(() => exitCode !== null, 'exit');
  assert.equal(exitCode, 3);
  assert.equal(sessions.size, 0);
  assert.throws(() => session.write('x'), /exited/);
});

test('closing the stream ends the shell, and the session limit holds', { ...real, skip: real.skip || (!posix && 'posix shell test') }, async () => {
  const sessions = createPtySessions({ runtime, shell: bash, maxSessions: 1 });
  const first = sessions.open({ cols: 40, rows: 8 });
  assert.throws(() => sessions.open({ cols: 40, rows: 8 }), /too many/);
  first.close();
  assert.equal(sessions.size, 0);
  const second = sessions.open({ cols: 40, rows: 8 });
  sessions.closeAll();
  assert.equal(sessions.get(second.sid), null);
});
