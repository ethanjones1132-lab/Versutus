// ─── The glanceable snapshot ──────────────────────────────────────
// The pure half of the Home widget (FUTURE-ITEMS.md §4): fold the facts this
// client already holds into the one small shape a widget can render, with no
// gateway call and no storage of its own. The write point that keeps it
// current, and the target that draws it, are their own slices.
//
// Three rules run through it, all of them "do not overclaim":
// - `writtenAt` is always present, so a snapshot frozen since the last write
//   can say WHEN it was written instead of reading as live.
// - The one line is a fact this device recorded — a judged run's own summary,
//   or the gateway's own verdict on a routine — never a line composed here.
// - A read that named nothing produces no line at all, rather than "0 runs".

import { runIsInFlight } from '@/lib/activity/run-partition';
import { describeCronHealth, type CronJob } from '@/lib/gateway/cron';
import { isTerminalRunStatus, type ActivityRun } from '@/lib/gateway/runs';
import type { ConnectionStatus } from '@/lib/gateway/types';
import type { UsageReading } from '@/lib/usage/types';
import { widgetPlans, type GlanceablePlan } from '@/lib/widget/widget-plans';

/**
 * The small shape a widget renders: this client's connection, how much work is
 * in flight, how much of it is blocked on the operator, the newest outcome, and
 * when all of that was true. Nothing here is fetched — it is what the app
 * already knew at `writtenAt`.
 */
/** A run in flight, in the words the operator typed, for the large widget cell. */
export type GlanceableRun = { title: string; state: string };

/** One Bot as the widget's quick-launch row draws it: id, and the roster's name. */
export type GlanceableBot = { id: string; label: string };

/** A Bot read from the roster; the label is absent when the Gate did not name it. */
export type GlanceableFactBot = { id: string; label?: string };

export type RoutineAlerts = { late: number; failing: number };

export type GlanceableSnapshot = {
  /** The connection state the app last observed. */
  status: ConnectionStatus;
  /** Runs this client is still driving. */
  runsInFlight: number;
  /** In-flight runs stopped on the operator's decision. */
  approvalsPending: number;
  /** The newest judged outcome, run or routine, in its own words. */
  lastResult?: string;
  /** In-flight runs, newest first. Absent when there are none. */
  runs?: GlanceableRun[];
  /** Up to three recent Bots for the quick-launch rows. Absent when there are none. */
  bots?: GlanceableBot[];
  /** Complete Roster for widget configuration; an explicit empty list means no Bots. */
  configBots?: GlanceableBot[];
  /** Routines that need the operator: those past due and those failing. Absent when neither. */
  routineAlerts?: RoutineAlerts;
  /** True when the device asked the widget to keep the result and Bot names off it. */
  redact?: boolean;
  /** What is left on each plan the PC read (FUTURE-ITEMS item 6). Absent when none was read. */
  plans?: GlanceablePlan[];
  /** When the PC read those plans, which is older than `writtenAt` between reads. */
  plansAt?: number;
  /** When the snapshot was composed — always present, so staleness is sayable. */
  writtenAt: number;
};

/** What the app holds about a read: its connection, its runs, its routines, its roster. */
export type GlanceableFacts = {
  status: ConnectionStatus;
  runs: readonly ActivityRun[];
  routines: readonly CronJob[];
  /** The roster, in the order the Gate listed it. */
  bots?: readonly GlanceableFactBot[];
  /** The device's privacy preference, carried so the one write path sees it. */
  redact?: boolean;
  /** The PC's last Usage reading, as the Usage pages hold it. */
  usage?: UsageReading | null;
};

/**
 * A judged run's own one line, read the way the Activity tab already reads it:
 * `summary` is the result or error excerpt (runs.ts:56) and run-card shows it
 * for a run that has settled (run-card.tsx:120); the newest event preview
 * stands in only when the gateway sent no summary.
 */
function runResult(run: ActivityRun): string | null {
  const summary = run.summary?.trim();
  if (summary) return summary;
  const preview = run.events[run.events.length - 1]?.preview?.trim();
  return preview ? preview : null;
}

const UNTITLED = 'Untitled run';

function runTitle(run: ActivityRun): string {
  const firstLine = run.prompt.split(/\r?\n/, 1)[0]?.trim();
  return firstLine ? firstLine : UNTITLED;
}

function runState(run: ActivityRun): string {
  return run.status === 'waiting-approval' ? 'Waiting for approval' : 'Running';
}

/**
 * The gateway's own verdict on a job that has actually been judged, with the
 * run it belongs to. `describeCronHealth` is that vocabulary (cron.ts:82) and
 * is imported rather than re-worded here; a job paused on purpose ('off') and
 * one that never ran ('unknown') are states of the JOB, not the outcome of a
 * run, so neither is a result to report.
 */
function routineVerdict(job: CronJob): { at: number; text: string } | null {
  const health = describeCronHealth(job);
  if (health.tone === 'off' || health.tone === 'unknown') return null;
  const at = job.lastRunAt ? Date.parse(job.lastRunAt) : Number.NaN;
  if (!Number.isFinite(at)) return null;
  return { at, text: health.label };
}

/**
 * Fold what the app holds into the widget's snapshot.
 *
 * The approval count is folded from the run rows rather than taken as an
 * argument: a run is the only thing this client can be waiting on, and the
 * provider marks the row `waiting-approval` the moment it asks
 * (gateway-provider.tsx:2243), so a caller cannot hand in a count the rows do
 * not support.
 */
export function glanceableSnapshot(
  facts: GlanceableFacts,
  now: number = Date.now(),
): GlanceableSnapshot {
  let runsInFlight = 0;
  let approvalsPending = 0;
  let newestRun: { at: number; text: string } | null = null;
  const runs: GlanceableRun[] = [];

  const labels = new Map<string, string>();
  for (const bot of facts.bots ?? []) {
    const id = bot.id.trim();
    const label = bot.label?.trim();
    if (id && label) labels.set(id, label);
  }
  const roster = new Map<string, GlanceableBot>();
  for (const bot of facts.bots ?? []) {
    const id = bot.id.trim();
    if (id) roster.set(id, { id, label: labels.get(id) ?? id });
  }
  const bots: GlanceableBot[] = [];
  const seenBots = new Set<string>();
  const addBot = (rawId: string | undefined): void => {
    const id = (rawId ?? '').trim();
    if (!id || seenBots.has(id) || bots.length >= 3) return;
    seenBots.add(id);
    bots.push({ id, label: labels.get(id) ?? id });
  };
  // Recent Bot Chats first — the runs the operator just watched — then the
  // roster, so a Bot with no recent run still has a way in.
  for (const run of facts.runs) addBot(run.botId);
  for (const bot of facts.bots ?? []) addBot(bot.id);

  for (const run of facts.runs) {
    // `runIsInFlight` is the one verdict the Activity list, the glance, the
    // drawer and Home read — including a restored row whose fate this device
    // never learned. Deliberately not `isTerminalRunStatus`: that regex reads
    // GATEWAY status strings and answers false for a run that is over, while
    // the shared predicate keeps the unfinished restored row in flight until a
    // settle re-poll gives it a real end (runs.ts:145-149).
    if (runIsInFlight(run)) {
      runsInFlight += 1;
      if (run.status === 'waiting-approval') approvalsPending += 1;
      runs.push({ title: runTitle(run), state: runState(run) });
      continue;
    }
    // Nothing to report from a settled run the gateway never judged: an
    // `unresolved` row that carries a learned finish is over, but it holds no
    // verdict, and a line here would claim one.
    if (!isTerminalRunStatus(run.status)) continue;
    const text = runResult(run);
    if (!text) continue;
    const at = run.finishedAt ?? run.startedAt;
    if (!newestRun || at > newestRun.at) newestRun = { at, text };
  }

  for (const job of facts.routines) {
    const verdict = routineVerdict(job);
    if (!verdict) continue;
    if (!newestRun || verdict.at > newestRun.at) newestRun = verdict;
  }

  // The same judgment `nextRunLabel` already makes when it reads 'due'
  // (cron.ts:128-132) — counted here, not worded: late is a next run at or
  // past now on a job that is not running now and not off/unknown on purpose.
  let routineAlerts: RoutineAlerts | null = null;
  for (const job of facts.routines) {
    const health = describeCronHealth(job);
    if (health.tone === 'off' || health.tone === 'unknown') continue;
    const nextAt = job.nextRunAt ? Date.parse(job.nextRunAt) : Number.NaN;
    const late = Number.isFinite(nextAt) && nextAt <= now && !job.running;
    if (!late && health.tone !== 'error') continue;
    if (routineAlerts === null) routineAlerts = { late: 0, failing: 0 };
    if (late) routineAlerts.late += 1;
    if (health.tone === 'error') routineAlerts.failing += 1;
  }

  const { plans, plansAt } = widgetPlans(facts.usage);
  return {
    status: facts.status,
    runsInFlight,
    approvalsPending,
    ...(newestRun ? { lastResult: newestRun.text } : {}),
    ...(runs.length > 0 ? { runs } : {}),
    ...(bots.length > 0 ? { bots } : {}),
    ...(facts.bots !== undefined ? { configBots: [...roster.values()] } : {}),
    ...(routineAlerts ? { routineAlerts } : {}),
    ...(facts.redact ? { redact: true } : {}),
    ...(plans.length > 0 ? { plans } : {}),
    ...(plansAt !== undefined ? { plansAt } : {}),
    writtenAt: now,
  };
}
