import { createButtonRuns } from '@/lib/tools/button-runs';
import { buttonLine, editButton, unsettled, type ToolButton } from '@/lib/tools/buttons';
import { commandResult } from '@/lib/tools/commands-client';
const button: ToolButton = {
  id: 'b',
  name: 'One',
  kind: 'command',
  command: 'echo ok',
  location: { environmentId: 'pc', root: 0, label: 'Root' },
  symbol: 'terminal',
  askFirst: false,
  showLastLine: false,
};
function setup() {
  let list = [button],
    now = 1;
  const start = jest.fn(async () => {
    throw Error('lost response');
  });
  const read = jest.fn(async () => ({ state: 'done' as const, finishedAt: 42 }));
  const store = createButtonRuns({
    now: () => now,
    makeId: () => 'run',
    buttons: () => list,
    blocked: () => undefined,
    save: async (fn) => {
      list = fn(list);
      return true;
    },
    start,
    read,
    stop: async () => {},
    changed: () => {},
    error: jest.fn(),
  });
  return {
    store,
    start,
    read,
    last: () => list[0]?.last,
    tick: () => {
      now += 3501;
    },
    remove: () => {
      list = [];
    },
  };
}
test('one press, a lost response, one run settled by reading', async () => {
  const s = setup();
  expect(s.store.press(button)).toBe('started');
  expect(s.store.press(button)).toBe('already');
  await s.store.idle();
  expect(s.start).toHaveBeenCalledTimes(1);
  expect(s.last()).toMatchObject({ state: 'done', runId: 'run' });
});
test('a tap from before an edit cannot dispatch the old command or bypass confirmation', async () => {
  const s = setup();
  s.store.press({ ...button, command: 'echo different' });
  await s.store.idle();
  expect(s.start).not.toHaveBeenCalled();
  expect(s.last()).toBeUndefined();
});
test('renaming retains the result but changing jobs clears it and a live job is locked', () => {
  const last = { runId: 'out', startedAt: 1, finishedAt: 4, state: 'done' as const, line: 'private' };
  const old = { ...button, last };
  expect(editButton(old, { ...button, name: 'New' }).last).toEqual(last);
  expect(editButton(old, { ...button, command: 'echo new' }).last).toBeUndefined();
  expect(editButton(old, { ...button, location: { ...button.location, root: 1 } }).last).toBeUndefined();
  expect(() =>
    editButton({ ...button, last: { ...last, finishedAt: undefined, state: 'running' } }, button),
  ).toThrow();
});
test('an unconfirmed stop warns that the process could still be running', () => {
  const result = commandResult(
    {
      name: 'Test',
      runId: 'r',
      status: 'unknown',
      reason: 'stop_unconfirmed',
      startedAt: 1,
      finishedAt: 3,
      exitCode: null,
    },
    false,
  );
  expect(result.state).toBe('unknown');
  expect(result.line).toMatch(/still be running/);
});
test('arming one disarms another and expires', () => {
  const s = setup(),
    a = { ...button, askFirst: true };
  expect(s.store.press(a)).toBe('armed');
  expect(s.store.press({ ...a, id: 'next' })).toBe('armed');
  expect(s.store.press(a)).toBe('armed');
  s.tick();
  expect(s.store.press(a)).toBe('armed');
  s.store.dispose();
});
test('lost touch is unknown until the next read', async () => {
  const s = setup();
  s.read.mockRejectedValueOnce(Error('offline'));
  s.store.press(button);
  await s.store.idle();
  expect(s.last()?.state).toBe('unknown');
  await s.store.check();
  expect(s.last()?.state).toBe('done');
});
test('a failed local write cannot launch a command or strand the button lock', async () => {
  const start = jest.fn(),
    error = jest.fn();
  const store = createButtonRuns({
    now: () => 1,
    makeId: () => 'run',
    buttons: () => [button],
    blocked: () => undefined,
    save: async () => {
      throw Error('full');
    },
    start,
    read: jest.fn(),
    stop: jest.fn(),
    changed: jest.fn(),
    error,
  });
  store.press(button);
  await store.idle();
  expect(start).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalled();
  expect(store.press(button)).toBe('started');
  await store.idle();
});
test('a deleted button cannot return when a lost reply is recovered', async () => {
  const s = setup();
  s.read.mockImplementationOnce(async () => {
    s.remove();
    return { state: 'done', finishedAt: 2 };
  });
  s.store.press(button);
  await s.store.idle();
  expect(s.last()).toBeUndefined();
});

// Seen on the A54: a command stopped by hand read "Failed" in red on its button.
test('a run stopped by hand is stopped, not failed; one cut off at the hour did fail', () => {
  const run = { name: 'Test', runId: 'r', status: 'stopped' as const, startedAt: 1, finishedAt: 3, exitCode: null };
  const last = commandResult(run, true);
  expect(last).toMatchObject({ state: 'stopped', line: 'Stopped', finishedAt: 3 });
  expect(buttonLine({ ...button, last }, 5, {})).toEqual({ text: 'Stopped', tone: 'soft' });
  expect(commandResult({ ...run, status: 'failed', reason: 'too_long' }, true).state).toBe('failed');
});
test('a stopped button can be pressed again', () => {
  expect(unsettled({ runId: 'r', startedAt: 1, state: 'stopped' })).toBe(false);
});
