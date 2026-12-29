// ─── Pure decision helper for a notification tap (FUTURE-ITEMS.md §1c) ────
// Free of expo-notifications calls, so every routing rule is jest-pinnable
// without mocks. The only imports are the notice markers, which pull
// expo-notifications for their trigger-type constants alone. The response
// listener in src/app/_layout.tsx reads the response's data payload and
// applies this decision to the router.
//
// Before this module every tap landed on Activity. A tap now routes on the
// payload's `kind`; a payload that is absent, half-shaped, or names a kind
// this sprint does not route still lands on Activity, exactly as before.

import { APPROVAL_NOTICE_DATA_KIND } from './categories';
import { ROUTINE_NOTICE_DATA_KIND } from './routine-schedule';
import { WEEKLY_REPORT_NOTICE_DATA_KIND } from './weekly-report-schedule';
import type { RoutineFeed } from '@/lib/gateway/activity-feed';

/** data.kind marker a run notice carries, so a tap knows the run. */
export const RUN_NOTICE_DATA_KIND = 'run';

/** data.kind marker a Gate automation notice carries, so a tap opens that result. */
export const AUTOMATION_NOTICE_DATA_KIND = 'automation';

/** data.kind marker an A5 routine notice carries, so a tap knows its job. */
export const ROUTINE_PUSH_NOTICE_DATA_KIND = 'routine';

/** data.kind marker a plan notice carries; a tap opens Usage. */
export const USAGE_NOTICE_DATA_KIND = 'usage';

/** data.kind marker a model reply notice carries, so a tap knows its session. */
export const REPLY_NOTICE_DATA_KIND = 'reply';

/** data.kind marker an agent-question notice carries; a tap opens that Bot's chat. */
export const QUESTION_NOTICE_DATA_KIND = 'question';

/**
 * Where a notification payload asks a tap to go. The ids travel with the
 * route so the screen that opens can name the exact routine, run, or
 * approval-pending run; they are the same ids the relay must supply once true
 * push ships (Solution A5). A weekly report carries none: its destination
 * takes no argument, because the Scorecards section reads this device's runs
 * when it opens.
 */
export type TapRoute =
  | { kind: 'button'; runId: string; gatewayKey?: string }
  | { kind: 'routine'; jobId: string; botId: string }
  | { kind: 'run'; runId: string }
  | { kind: 'automation'; runId: string; gatewayKey?: string }
  | { kind: 'usage'; gatewayKey?: string }
  | { kind: 'hermes' | 'routines' | 'brief'; gatewayKey?: string }
  | { kind: 'routine-alert'; routine: string; gatewayKey?: string }
  | { kind: 'approval'; runId: string }
  | { kind: 'reply'; sessionId: string; botId?: string; gatewayKey?: string }
  | { kind: 'weekly-report' };

/**
 * The route a notification tap asks for, or null when the payload is absent
 * or unrecognized — null means the caller's Activity fallback.
 *
 * A `kind` names the destination, but the ids it needs must be present: a
 * routine notice without its jobId cannot open a routine, and a run notice
 * without its runId cannot name a run. A half-shaped payload is unrecognized,
 * not a half-route — never guess an id.
 */
export function routeForTap(data: unknown): TapRoute | null {
  if (!data || typeof data !== 'object') return null;
  const payload = data as Record<string, unknown>;
  if (payload.kind === 'hermes' || payload.kind === 'routines' || payload.kind === 'brief') {
    const gatewayKey = nonEmptyString(payload.gatewayKey);
    return { kind: payload.kind, ...(gatewayKey ? { gatewayKey } : {}) };
  }
  if (payload.kind === 'routine-alert') {
    const routine = nonEmptyString(payload.routine);
    const gatewayKey = nonEmptyString(payload.gatewayKey);
    if (!routine || !/^backend:[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?::[A-Za-z0-9][A-Za-z0-9._-]{0,127}){1,2}$/.test(routine) || routine.includes('..')) return null;
    return { kind: 'routine-alert', routine, ...(gatewayKey ? { gatewayKey } : {}) };
  }
  if (payload.kind === 'button') {
    const runId = nonEmptyString(payload.runId);
    const gatewayKey = nonEmptyString(payload.gatewayKey);
    return runId ? { kind: 'button', runId, ...(gatewayKey ? { gatewayKey } : {}) } : null;
  }

  if (
    payload.kind === ROUTINE_NOTICE_DATA_KIND ||
    payload.kind === ROUTINE_PUSH_NOTICE_DATA_KIND
  ) {
    const jobId = nonEmptyString(payload.jobId);
    const botId = nonEmptyString(payload.botId);
    if (!jobId || !botId) return null;
    return { kind: 'routine', jobId, botId };
  }

  if (payload.kind === RUN_NOTICE_DATA_KIND) {
    const runId = nonEmptyString(payload.runId);
    if (!runId) return null;
    return { kind: 'run', runId };
  }

  // A Gate automation names its result. Without that id the notice is
  // unrecognized, the same rule as a run notice that names none.
  if (payload.kind === AUTOMATION_NOTICE_DATA_KIND) {
    const runId = nonEmptyString(payload.runId);
    if (!runId) return null;
    const gatewayKey = nonEmptyString(payload.gatewayKey);
    return { kind: 'automation', runId, ...(gatewayKey ? { gatewayKey } : {}) };
  }

  if (payload.kind === USAGE_NOTICE_DATA_KIND) {
    const gatewayKey = nonEmptyString(payload.gatewayKey);
    return { kind: 'usage', ...(gatewayKey ? { gatewayKey } : {}) };
  }

  // An approval names the run awaiting the decision — the payload both the
  // local notice (local.ts) and the Gate relay (push-notifier.mjs) post. The
  // gateway key rides along unread; like a run notice, the route needs only
  // the run, and an approval that names none is unrecognized, not a half-route.
  if (payload.kind === APPROVAL_NOTICE_DATA_KIND) {
    const runId = nonEmptyString(payload.runId);
    if (!runId) return null;
    return { kind: 'approval', runId };
  }

  if (payload.kind === REPLY_NOTICE_DATA_KIND) {
    const sessionId = nonEmptyString(payload.sessionId);
    if (!sessionId) return null;
    const botId = typeof payload.botId === 'string' && payload.botId.length > 0 ? payload.botId : undefined;
    const gatewayKey = nonEmptyString(payload.gatewayKey) ?? undefined;
    return { kind: 'reply', sessionId, ...(botId ? { botId } : {}), ...(gatewayKey ? { gatewayKey } : {}) };
  }

  if (payload.kind === QUESTION_NOTICE_DATA_KIND) {
    const sessionId = nonEmptyString(payload.sessionId);
    const botId = nonEmptyString(payload.botId);
    if (!sessionId || !botId) return null;
    const gatewayKey = nonEmptyString(payload.gatewayKey) ?? undefined;
    return { kind: 'reply', sessionId, botId, ...(gatewayKey ? { gatewayKey } : {}) };
  }

  // A weekly report notice is only its kind: the tap opens the scorecard
  // surface, which needs no id because it reads this device's runs itself.
  // Any keys a push relay later adds ride along unread (Solution A5).
  if (payload.kind === WEEKLY_REPORT_NOTICE_DATA_KIND) return { kind: 'weekly-report' };

  return null;
}

/** A present, non-empty string id — anything else is not an id. */
function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Only a complete read can establish that the routine that sent a notice is gone. */
export function routineAlertDestination(routine: string, pc: string | undefined, feed?: RoutineFeed) {
  const backend = routine.split(':')[1];
  const removed = feed?.backends.some(row => row.id === backend && row.status === 'complete') &&
    !feed.routines.some(row => `backend:${row.backendId}:${row.scopeBotId ? row.scopeBotId + ':' : ''}${row.id}` === routine);
  return removed
    ? { pathname: '/routines' as const, params: { warning: 'This routine is no longer on this PC.', pc } }
    : { pathname: '/routines/[id]' as const, params: { id: routine, alert: '1', pc } };
}
