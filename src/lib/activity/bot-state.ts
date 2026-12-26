/**
 * What each Bot is doing, and what is waiting on the operator.
 *
 * Pure rules over what this Gate reports. Work with no recorded Bot changes no
 * Bot's state, and a waiting item with no Bot stays without one.
 */
import type { HermesNow } from '@/lib/alerts/alerts';
import { runIsInFlight } from '@/lib/activity/run-partition';
import { approvalInboxCopy, type ApprovalRow } from '@/lib/gateway/approvals';
import type { PublicBot } from '@/lib/gateway/bots';
import type { AgentQuestion, QuestionOption } from '@/lib/gateway/questions';
import { botReportedRoutable } from '@/lib/gateway/roster-tap';
import type { ActivityRun } from '@/lib/gateway/runs';
import type { TurnMeta } from '@/lib/gateway/turns';

export type BotState =
  | { kind: 'waiting' }
  | { kind: 'down'; starting: boolean }
  | { kind: 'working'; label: string; since: number }
  | { kind: 'finished'; at: number }
  | { kind: 'ready' }
  | { kind: 'offline' }
  | { kind: 'setup' };

/** Each Bot's one state: waiting on you, then working, then when it last finished. */
export function botStates(input: {
  bots: readonly PublicBot[];
  runs: readonly ActivityRun[];
  turns: readonly TurnMeta[];
  questions: readonly AgentQuestion[];
  approvals: readonly ApprovalRow[];
  /** Not connected: nothing is known to be still going, or ready. */
  offline?: boolean;
  hermesFor?: (bot: PublicBot) => HermesNow | undefined;
}): ReadonlyMap<string, BotState> {
  const waiting = new Set<string | null | undefined>([
    ...input.questions.map((question) => question.botId),
    ...input.approvals.map((approval) => approval.botId),
    ...input.runs.filter((run) => run.status === 'waiting-approval').map((run) => run.botId),
  ]);
  const working = new Map<string, { label: string; since: number }>();
  const finished = new Map<string, number>();
  const work = (botId: string, label: string, since: number) => {
    if (input.offline) return;
    const known = working.get(botId);
    if (!known || since > known.since) working.set(botId, { label, since });
  };
  const finish = (botId: string, at: number) => finished.set(botId, Math.max(at, finished.get(botId) ?? 0));

  for (const run of input.runs) {
    if (!run.botId) continue;
    if (runIsInFlight(run)) work(run.botId, run.prompt, run.startedAt);
    else if (run.status === 'complete' && run.finishedAt) finish(run.botId, run.finishedAt);
  }
  for (const turn of input.turns) {
    if (!turn.botId) continue;
    if (turn.status === 'running' && turn.startedAt) work(turn.botId, 'Replying to you', turn.startedAt);
    else if (turn.status === 'done' && turn.finishedAt) finish(turn.botId, turn.finishedAt);
  }

  const stateOf = (bot: PublicBot): BotState => {
    if (waiting.has(bot.id)) return { kind: 'waiting' };
    const hermes = input.hermesFor?.(bot);
    if (hermes && hermes.state !== 'up') return { kind: 'down', starting: hermes.state === 'starting' };
    const now = working.get(bot.id);
    if (now) return { kind: 'working', ...now };
    if (!botReportedRoutable(bot)) return { kind: 'setup' };
    const at = finished.get(bot.id);
    if (at !== undefined) return { kind: 'finished', at };
    return { kind: input.offline ? 'offline' : 'ready' };
  };
  return new Map(input.bots.map((bot) => [bot.id, stateOf(bot)]));
}

const MINUTE = 60_000;

/** A Bot's state in the few words its card has room for. */
export function botStateLine(state: BotState, now: number): string {
  switch (state.kind) {
    case 'waiting':
      return 'Waiting on you';
    case 'down':
      return state.starting ? 'Hermes is starting' : 'Hermes is down';
    case 'working':
      return state.label.replace(/\s+/g, ' ').trim() || 'Working';
    case 'finished':
      return `Finished ${ago(now - state.at)}`;
    case 'setup':
      return 'Not set up yet';
    case 'offline':
      return 'Offline';
    default:
      return 'Ready';
  }
}

/** The PC's clock can run ahead of the phone's, so nothing is ever in the future. */
export function ago(elapsed: number): string {
  const minutes = Math.floor(elapsed / MINUTE);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

type Waiting = { id: string; botId?: string; text: string; at?: number };
export type WaitingItem =
  | (Waiting & { kind: 'question'; question: AgentQuestion })
  | (Waiting & { kind: 'approval'; approval: ApprovalRow });

function when(stamp: string | undefined): number | undefined {
  const at = stamp ? Date.parse(stamp) : NaN;
  return Number.isFinite(at) ? at : undefined;
}

/** Everything waiting on the operator, the longest wait first. An undated one goes last. */
export function waitingQueue(questions: readonly AgentQuestion[], approvals: readonly ApprovalRow[]): WaitingItem[] {
  const items: WaitingItem[] = [
    ...questions.map((question) => ({
      kind: 'question' as const,
      id: question.questionId,
      botId: question.botId,
      text: question.prompts[0]?.text || question.title || 'A question for you',
      at: when(question.createdAt),
      question,
    })),
    ...approvals.map((approval) => ({
      kind: 'approval' as const,
      id: approval.approvalId,
      botId: approval.botId,
      text: approvalInboxCopy(approval),
      at: when(approval.createdAt),
      approval,
    })),
  ];
  return items.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity) || 0);
}

/** The options to offer as buttons, when one tap is a whole answer. */
export function inlineOptions(question: AgentQuestion): QuestionOption[] | null {
  const [prompt, ...more] = question.prompts;
  if (!prompt || more.length > 0 || prompt.mode !== 'single') return null;
  return prompt.options.length > 0 && prompt.options.length <= 3 ? prompt.options : null;
}
