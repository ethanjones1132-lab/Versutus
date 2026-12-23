// ─── The approval inbox rows ──────────────────────────────────────────────
// The Gate's `approvals.pending` answer (D1) is a projection: every row is a
// pending CLI-environment approval with its class and one-line summary. This
// parses it into the shape the inbox renders. It fails closed — a row with no
// id is dropped, and an unfamiliar `type` reads as `unknown`, which the policy
// never auto-approves.

import { plainCause } from '@/lib/gateway/error-humanizer';
import { isAutoApprovable, normalizeApprovalClass, type ApprovalClass } from '@/lib/gateway/approval-policy';

export type ApprovalRow = {
  approvalId: string;
  cls: ApprovalClass;
  runId?: string;
  environmentId?: string;
  botId?: string;
  operation?: string;
  summary?: string;
  createdAt?: string;
};

export type GateApprovalDecision = {
  approvalId: string;
  requestedAt: string;
  decidedAt: string;
  decision: 'approved' | 'denied' | 'expired' | 'withdrawn' | 'gate-restart';
  source: 'voice' | 'typed';
  backend: string | null;
  bot: string | null;
  sessionTag: string | null;
  actionClass: string;
  tool: string | null;
  summary: string;
  decidedBy: string | null;
  latencyMs: number;
};

export async function listApprovalDecisions(
  client: Pick<import('@/lib/portal/adapters').PortalClient, 'rpcRequest'>,
  limit = 50,
): Promise<GateApprovalDecision[]> {
  const result = await client.rpcRequest<{ decisions: GateApprovalDecision[] }>('approvals.decisions', { limit });
  return result.decisions;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** The list payload may arrive as `approvals` (Gate) or `pending`/`requests`. */
function collectionFrom(payload: unknown): unknown[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const record = payload as Record<string, unknown>;
  for (const key of ['approvals', 'pending', 'requests', 'items']) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
  }
  return [];
}

export function approvalRowsFromUnknown(payload: unknown): ApprovalRow[] {
  const rows: ApprovalRow[] = [];
  for (const raw of collectionFrom(payload)) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    const approvalId = text(record.approvalId) ?? text(record.id);
    if (!approvalId) continue;
    rows.push({
      approvalId,
      cls: normalizeApprovalClass(record.type ?? record.risk ?? record.action ?? record.class),
      runId: text(record.runId),
      environmentId: text(record.environmentId),
      botId: text(record.botId),
      operation: text(record.operation),
      summary: text(record.summary) ?? text(record.description),
      createdAt: text(record.createdAt),
    });
  }
  return rows;
}

/** The inbox row's lead line: the Gate's summary, else an honest class line. */
export function approvalInboxCopy(row: ApprovalRow): string {
  if (row.summary) return row.summary;
  return `A ${approvalClassLabel(row.cls)} command needs your approval.`;
}

export function approvalClassLabel(cls: ApprovalClass): string {
  return cls.replace(/_/g, ' ');
}

/**
 * The rows a batch Approve may cover. Fail closed: only the class the Gate
 * already treats as safe (read-only) qualifies, so a batch control can never
 * sweep a destructive or unknown class through.
 */
export function batchApprovableRows(rows: ApprovalRow[]): ApprovalRow[] {
  return rows.filter((row) => isAutoApprovable(row.cls));
}

/**
 * A refused decision is usually about the decision — a scope or auth refusal
 * the operator has to read the Gate's own sentence for. One refusal is not:
 * the approval was already settled while this list still showed it (decided on
 * another device, the run that raised it ended, the Gate's own timeout), so
 * `approval.approve` / `approval.deny` answers 404 `unknown_approval` with
 * `Unknown approval "<id>"`. Quoted that way the Gate's sentence reads as a bug
 * in the operator's own tap, and the row it names is already dead.
 */
const SETTLED_APPROVAL_NOTICE =
  'This request is no longer waiting — the Gate already settled it or it expired.';

/** The Gate's own sentence for that one refusal, for a rejection that lost its code. */
const UNKNOWN_APPROVAL_SENTENCE = /^Unknown approval "[^"]*"$/;

/**
 * Whether a refused decision is the "no longer waiting" outcome rather than a
 * refusal of the decision itself.
 *
 * The Gate's machine-readable code decides it whenever the rejection carries
 * one (`GatewayRpcError` from the RPC route, `GatewayHttpError` from a plain
 * route), so an auth or scope refusal that happens to quote these words is
 * never rewritten into the wrong story. Only an error with no code at all —
 * a transport that dropped it — falls back to the Gate's exact sentence.
 */
export function approvalNoLongerWaiting(caught: unknown): boolean {
  const code = (caught as { code?: unknown } | null | undefined)?.code;
  if (typeof code === 'string' && code.trim()) return code.trim() === 'unknown_approval';
  if (!(caught instanceof Error)) return false;
  return UNKNOWN_APPROVAL_SENTENCE.test(caught.message.trim());
}

/**
 * The line a refused decision is named with: plain language for the settled
 * case, and the Gate's own message unchanged for every other answer it gave.
 */
export function refusalMessage(caught: unknown): string {
  if (approvalNoLongerWaiting(caught)) return SETTLED_APPROVAL_NOTICE;
  return plainCause(caught);
}
