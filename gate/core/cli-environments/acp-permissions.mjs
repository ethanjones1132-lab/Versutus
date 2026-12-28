/**
 * Answer the requests an ACP agent sends back to the Gate (ADR 0017).
 *
 * The only one the Gate serves is `session/request_permission`: the agent is
 * about to run a tool and asks first. That question goes to the approval inbox
 * like every other runtime's, and the agent is answered with one of the
 * options it offered. Everything else the protocol lets an agent ask of a
 * client (reading or writing files, running a terminal) is refused, because
 * the Gate declared none of those capabilities in `initialize`.
 */

import { acpChange } from './change-kind.mjs';

/** ACP tool kinds that only read; the approval service passes these without a prompt. */
const READ_KINDS = new Set(['read', 'search', 'think']);

/** One line the inbox can show, built from what the agent says it is doing. */
export function acpPermissionSummary(toolCall = {}) {
  const raw = [toolCall.title, toolCall.kind].find((value) => typeof value === 'string' && value.trim())
    ?? 'tool call';
  return raw.replace(/[\r\n\u2028\u2029]+/g, ' ').trim().slice(0, 160);
}

/**
 * The option that carries a ruling. Approval picks a one-time allow and never
 * an "always" grant on the operator's behalf, unless one-time is not offered;
 * denial picks a one-time reject. With no matching option the request is
 * answered `cancelled`, which every ACP agent must accept.
 */
export function acpPermissionOutcome(options = [], approved) {
  const list = Array.isArray(options) ? options : [];
  const pick = (kind) => list.find((option) => option?.kind === kind && typeof option.optionId === 'string');
  const chosen = approved
    ? (pick('allow_once') ?? pick('allow_always'))
    : (pick('reject_once') ?? pick('reject_always'));
  return chosen
    ? { outcome: { outcome: 'selected', optionId: chosen.optionId } }
    : { outcome: { outcome: 'cancelled' } };
}

function refused(method) {
  const error = new Error(`the Versutus Gate does not offer "${method}" to ACP agents`);
  error.code = 'method_not_supported';
  return error;
}

/**
 * @param {object} request    the JSON-RPC request from the agent
 * @param {object} context
 * @param {object} context.approvals    the ApprovalService
 * @param {string} context.environmentId
 * @param {number} context.timeoutMs    how long the inbox may take to rule
 * @param {Function} [context.announce] tells the session's listeners about the approval
 */
export async function answerAcpServerRequest({ method, params = {} } = {}, {
  approvals,
  environmentId,
  timeoutMs,
  announce,
} = {}) {
  if (method !== 'session/request_permission') throw refused(method);
  if (!approvals) throw new Error('acp: no approval inbox is connected');

  const sessionId = typeof params.sessionId === 'string' ? params.sessionId : null;
  const toolCall = params.toolCall ?? {};
  const summary = acpPermissionSummary(toolCall);
  const normalized = await approvals.normalize({
    type: READ_KINDS.has(toolCall.kind) ? 'read' : 'workspace_write',
    runId: sessionId,
    environmentId,
    adapterId: 'acp',
    operation: typeof toolCall.kind === 'string' && toolCall.kind ? toolCall.kind : 'tool',
    summary,
    change: acpChange(toolCall),
  });

  let ruling = normalized;
  if (normalized?.decision !== 'approve' && normalized?.decision !== 'deny') {
    const say = (state) => {
      if (!sessionId || !normalized?.approvalId) return;
      announce?.({ sessionId, approvalId: normalized.approvalId, summary, state });
    };
    say('pending');
    const waiting = approvals.waitForDecision(normalized?.approvalId);
    let timer;
    let expired = false;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        expired = true;
        Promise.resolve(approvals.decide(normalized?.approvalId, 'deny', { outcome: 'expired' })).then(resolve, reject);
      }, timeoutMs);
      timer.unref?.();
    });
    try {
      ruling = await Promise.race([waiting, timeout]);
    } finally {
      clearTimeout(timer);
    }
    say(expired ? 'expired' : ruling?.decision === 'approve' ? 'approved' : 'denied');
  }

  return acpPermissionOutcome(params.options, ruling?.decision === 'approve');
}
