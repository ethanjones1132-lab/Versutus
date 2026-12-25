export const NAME_MAX = 22;
export const symbols = ['terminal', 'play', 'check', 'branch', 'refresh', 'spark', 'folder', 'bolt'] as const;
export type ToolSymbol = (typeof symbols)[number];
export type RunLocation = { environmentId: string; root: number; label: string };
export type ButtonResult = {
  runId: string;
  startedAt: number;
  finishedAt?: number;
  seen?: boolean;
  state: 'running' | 'paused' | 'done' | 'failed' | 'stopped' | 'waiting' | 'unknown';
  line?: string;
  step?: { at: number; of: number };
  sessionId?: string;
  /** The Gate result, when this button started the routine on the PC. */
  gateRunId?: string;
};
export type ToolButton = {
  id: string;
  name: string;
  symbol: ToolSymbol;
  askFirst: boolean;
  showLastLine: boolean;
  last?: ButtonResult;
} & (
  | { kind: 'command'; command: string; location: RunLocation }
  | { kind: 'bot'; botId: string; prompt: string }
  | { kind: 'workflow'; workflowId: string }
);
export function stopsTheGate(text: string) {
  const plain = text.replace(/["'\x60^]/g, '').replace(/\\/g, '/');
  return /(?:^|[\s/;|&])(?:cli\.mjs|versutus-gate)\s+service\s+(?:stop|restart|uninstall)\b/i.test(plain);
}
export function looksDestructive(text: string) {
  return /(?:^|[;&|\s])(?:rm|rmdir|del|erase|remove-item|taskkill|stop-process|shutdown|restart-computer|drop\s+(?:table|database))\b|(?:^|[;&|\n])\s*format\b|\bgit\s+(?:push\b.*\s(?:--force(?:-with-lease)?|-f)\b|reset\b.*--hard\b|clean\b.*-[a-z]*f)/i.test(
    text,
  );
}
export function buttonIssue(button: ToolButton) {
  if (!button.name.trim() || button.name.length > NAME_MAX) return 'Choose a name up to 22 characters.';
  if (button.kind === 'bot' && (!button.botId || !button.prompt.trim()))
    return 'Choose a Bot and give it a job.';
  if (button.kind === 'workflow' && !button.workflowId) return 'Pick a workflow.';
  if (button.kind === 'command') {
    if (stopsTheGate(button.command))
      return 'Stopping the Gate would cut off this button and your connection.';
    if (!button.command.trim() || !button.location?.environmentId)
      return 'Enter a command and choose a folder.';
  }
}
export function moveButton(list: ToolButton[], id: string, by: number) {
  const i = list.findIndex((b) => b.id === id);
  if (i < 0 || i + by < 0 || i + by >= list.length) return list;
  const next = list.slice();
  next.splice(i + by, 0, ...next.splice(i, 1));
  return next;
}
export function since(at: number, now = Date.now()) {
  const min = Math.max(0, Math.floor((now - at) / 60000));
  return min < 1
    ? 'just now'
    : min < 60
      ? min + 'm ago'
      : min < 1440
        ? Math.floor(min / 60) + 'h ago'
        : Math.floor(min / 1440) + 'd ago';
}
export type ButtonLine = { text: string; tone: 'soft' | 'good' | 'bad' | 'wait' };
export function buttonLine(
  b: ToolButton,
  now: number,
  { armed, botKnown, workflowKnown }: { armed?: boolean; botKnown?: boolean; workflowKnown?: boolean },
): ButtonLine | null {
  if (armed) return { text: 'Tap to run', tone: 'wait' };
  if (b.kind === 'bot' && botKnown === false) return { text: 'Bot not found', tone: 'soft' };
  if (b.kind === 'workflow' && workflowKnown === false) return { text: 'Workflow not found', tone: 'soft' };
  const r = b.last;
  if (!r) return null;
  switch (r.state) {
    case 'running':
      return { text: r.step ? 'Step ' + r.step.at + ' of ' + r.step.of : 'Running', tone: 'soft' };
    case 'waiting':
      return { text: 'Waiting on you', tone: 'wait' };
    case 'paused':
      return { text: 'Paused', tone: 'wait' };
    case 'failed':
      return { text: 'Failed', tone: 'bad' };
    case 'stopped':
      return { text: 'Stopped', tone: 'soft' };
    case 'done':
      if (!r.finishedAt) break;
      if (b.kind !== 'command' && !r.seen) return { text: 'Read it', tone: 'good' };
      return {
        text:
          b.showLastLine && b.kind === 'command' && r.line ? r.line : 'Done · ' + since(r.finishedAt, now),
        tone: 'good',
      };
  }
  return { text: 'Not known', tone: 'soft' };
}
/** A key has room for one short line; the row under the keys and the label keep the whole of it. */
export function keyText(b: ToolButton, line: ButtonLine | null, now: number) {
  const finishedAt = b.last?.state === 'done' ? b.last.finishedAt : undefined;
  if (!line || !finishedAt) return line?.text;
  const ago = since(finishedAt, now);
  if (line.text !== 'Done · ' + ago) return line.text;
  return ago === 'just now' ? 'Done' : 'Done ' + ago.replace(' ago', '');
}
export const unsettled = (last?: ButtonResult) => !!last && !last.finishedAt && last.state !== 'failed' && last.state !== 'stopped';

export function sameJob(a: ToolButton, b: ToolButton) {
  switch (a.kind) {
    case 'command':
      return (
        b.kind === 'command' &&
        a.command === b.command &&
        a.location.environmentId === b.location.environmentId &&
        a.location.root === b.location.root
      );
    case 'bot':
      return b.kind === 'bot' && a.botId === b.botId && a.prompt === b.prompt;
    case 'workflow':
      return b.kind === 'workflow' && a.workflowId === b.workflowId;
  }
}

export function editButton(current: ToolButton, draft: ToolButton): ToolButton {
  if (unsettled(current.last)) throw new Error('Stop this run before changing the job.');
  return { ...draft, last: sameJob(current, draft) ? current.last : undefined };
}
