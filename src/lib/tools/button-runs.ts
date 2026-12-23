import { sameJob, unsettled, type ButtonResult, type ToolButton } from './buttons';

export type PressResult = 'started' | 'armed' | 'already' | { refused: string };
type Update = Partial<ButtonResult> & Pick<ButtonResult, 'state'>;
type Deps = {
  now: () => number;
  makeId: () => string;
  buttons: () => ToolButton[];
  blocked: (b: ToolButton) => string | undefined;
  save: (fn: (list: ToolButton[]) => ToolButton[]) => Promise<boolean>;
  start: (b: ToolButton, id: string, input?: string) => Promise<Update>;
  read: (b: ToolButton, id: string) => Promise<Update>;
  stop: (b: ToolButton, id: string) => Promise<void>;
  changed: (armedId?: string) => void;
  error: (text: string) => void;
};
export function createButtonRuns(d: Deps) {
  let armed: ToolButton | undefined,
    until = 0,
    timer: ReturnType<typeof setTimeout> | undefined;
  const busy = new Set<string>(),
    tasks = new Set<Promise<void>>();
  const report = () => d.error('This phone couldn’t save the result. Check the run before trying again.');
  const disarm = () => {
    clearTimeout(timer);
    armed = undefined;
    d.changed();
  };
  function track(task: Promise<void>) {
    tasks.add(task);
    void task.finally(() => tasks.delete(task));
  }
  async function patch(id: string, runId: string, update: Partial<ButtonResult>) {
    if (
      !(await d
        .save((list) =>
          list.map((b) =>
            b.id === id && b.last?.runId === runId ? { ...b, last: { ...b.last, ...update } } : b,
          ),
        )
        .catch(() => false))
    )
      report();
  }
  async function refresh(b: ToolButton, runId: string) {
    try {
      await patch(b.id, runId, await d.read(b, runId));
    } catch {
      await patch(b.id, runId, { state: 'unknown' });
    }
  }
  async function launch(b: ToolButton, input?: string) {
    const runId = d.makeId();
    let allowed = false;
    try {
      const stored = await d
        .save((list) =>
          list.map((row) => {
            if (row.id !== b.id || unsettled(row.last)) return row;
            if (!sameJob(row, b) || row.askFirst !== b.askFirst || row.last?.runId !== b.last?.runId)
              return row;
            allowed = true;
            return { ...row, last: { runId, startedAt: d.now(), state: 'running' } };
          }),
        )
        .catch(() => false);
      if (!stored) {
        report();
        return;
      }
      if (!allowed) {
        d.error('This button changed. Check it before running again.');
        return;
      }
      const reason = d.blocked(b);
      if (reason) {
        await patch(b.id, runId, { state: 'failed', finishedAt: d.now(), line: reason });
        return;
      }
      try {
        await patch(b.id, runId, await d.start(b, runId, input));
      } catch {
        await refresh(b, runId);
      }
    } finally {
      busy.delete(b.id);
    }
  }
  function press(b: ToolButton, input?: string): PressResult {
    if (busy.has(b.id) || unsettled(b.last)) return 'already';
    const reason = d.blocked(b);
    if (reason) return { refused: reason };
    if (b.askFirst && (armed?.id !== b.id || !sameJob(armed, b) || d.now() >= until)) {
      clearTimeout(timer);
      armed = b;
      until = d.now() + 3500;
      d.changed(b.id);
      timer = setTimeout(disarm, 3500);
      return 'armed';
    }
    disarm();
    busy.add(b.id);
    track(launch(b, input));
    return 'started';
  }
  async function check() {
    await Promise.all(
      d.buttons().map(async (b) => {
        if (!b.last || !unsettled(b.last) || busy.has(b.id)) return;
        busy.add(b.id);
        try {
          await refresh(b, b.last.runId);
        } finally {
          busy.delete(b.id);
        }
      }),
    );
  }
  async function stop(id: string) {
    const b = d.buttons().find((item) => item.id === id);
    if (!b?.last || !unsettled(b.last)) return;
    try {
      await d.stop(b, b.last.runId);
      await check();
    } catch {
      d.error('Couldn’t confirm Stop. Check the run again.');
    }
  }
  async function markSeen(id: string) {
    const b = d.buttons().find((item) => item.id === id);
    if (b?.last) await patch(id, b.last.runId, { seen: true });
  }
  return {
    press,
    stop,
    check,
    markSeen,
    disarm,
    dispose: () => clearTimeout(timer),
    idle: () => Promise.all(tasks),
  };
}
