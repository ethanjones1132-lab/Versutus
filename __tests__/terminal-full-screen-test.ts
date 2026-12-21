import {
  applyFrame,
  ctrlChord,
  emptyScreen,
  fitTerminal,
  KEY_SEQUENCES,
  paletteColour,
  rowText,
  runStyle,
  withCursor,
  type ScreenFrame,
} from '@/lib/terminal/screen';
import { parseTerminalSseEvent } from '@/lib/terminal/sse';

const frame = (patch: Partial<ScreenFrame>): ScreenFrame => ({
  cols: 20,
  rows: 3,
  cursor: { x: 0, y: 0, visible: true },
  lines: [],
  ...patch,
});

describe('a real terminal on the phone', () => {
  it('reads the session and screen events a newer Gate sends', () => {
    expect(parseTerminalSseEvent({ event: 'session', data: '{"sid":"s","mode":"pty","cols":90,"rows":30}' }))
      .toEqual({ kind: 'sid', sid: 's', mode: 'pty', cols: 90, rows: 30 });
    expect(parseTerminalSseEvent({ event: 'session', data: '{"sid":"s","mode":"line","reason":"pty_unavailable"}' }))
      .toEqual({ kind: 'sid', sid: 's', mode: 'line', reason: 'pty_unavailable' });
    const screen = parseTerminalSseEvent({ event: 'screen', data: JSON.stringify(frame({ lines: [{ y: 0, runs: [{ t: '$ ' }] }] })) });
    expect(screen.kind).toBe('screen');
    expect(parseTerminalSseEvent({ event: 'screen', data: '{"cols":1}' })).toEqual({ kind: 'skip' });
  });

  it('keeps the rows a frame does not name, and starts over on a full frame', () => {
    let model = emptyScreen(20, 3);
    model = applyFrame(model, frame({ full: true, lines: [{ y: 0, runs: [{ t: 'one' }] }, { y: 1, runs: [{ t: 'two' }] }] }));
    model = applyFrame(model, frame({ lines: [{ y: 1, runs: [{ t: 'TWO', fg: 2 }] }], cursor: { x: 3, y: 1, visible: true }, alt: 1 }));
    expect(model.lines.map(rowText)).toEqual(['one', 'TWO', '']);
    expect(model.cursor).toEqual({ x: 3, y: 1, visible: true });
    expect(model.alt).toBe(true);
    model = applyFrame(model, frame({ full: true, rows: 2, lines: [{ y: 0, runs: [{ t: 'fresh' }] }] }));
    expect(model.lines.map(rowText)).toEqual(['fresh', '']);
    // A row outside the screen is ignored rather than growing it.
    expect(applyFrame(model, frame({ rows: 2, lines: [{ y: 9, runs: [{ t: 'x' }] }] })).lines).toHaveLength(2);
  });

  it('draws the cursor as one inverse cell, inside a run or past the end', () => {
    expect(withCursor([{ t: 'abc', fg: 1 }], 1)).toEqual([{ t: 'a', fg: 1 }, { t: 'b', fg: 1, inv: 1 }, { t: 'c', fg: 1 }]);
    expect(withCursor([{ t: 'ab' }], 4)).toEqual([{ t: 'ab' }, { t: '  ' }, { t: ' ', inv: 1 }]);
    expect(withCursor([], 0)).toEqual([{ t: ' ', inv: 1 }]);
  });

  it('turns run colours into ones the app can draw', () => {
    const defaults = { fg: '#ffffff', bg: '#000000' };
    expect(paletteColour(1)).toBe('#e06c75');
    expect(paletteColour(16)).toBe('#000000');
    expect(paletteColour(231)).toBe('#ffffff');
    expect(paletteColour(232)).toBe('#080808');
    expect(runStyle({ t: 'x' }, defaults)).toEqual({ color: '#ffffff' });
    expect(runStyle({ t: 'x', fg: 1, b: 1 }, defaults)).toEqual({ color: '#ff7b86' });
    expect(runStyle({ t: 'x', fg: '#123456', inv: 1 }, defaults)).toEqual({ color: '#000000', backgroundColor: '#123456' });
    expect(runStyle({ t: 'x', fg: 'not a colour' }, defaults)).toEqual({ color: '#ffffff' });
  });

  it('sends the bytes a terminal expects for special keys and Ctrl chords', () => {
    expect(KEY_SEQUENCES.up).toBe('\x1b[A');
    expect(KEY_SEQUENCES.enter).toBe('\r');
    expect(ctrlChord('c')).toBe('\x03');
    expect(ctrlChord('D')).toBe('\x04');
    expect(ctrlChord('[')).toBe('\x1b');
    expect(ctrlChord('1')).toBe('1');
  });

  it('fits the screen to the view, within sensible bounds', () => {
    expect(fitTerminal(360, 480, 7.2, 16)).toEqual({ cols: 50, rows: 30 });
    expect(fitTerminal(10, 10, 7.2, 16)).toEqual({ cols: 20, rows: 6 });
  });
});
