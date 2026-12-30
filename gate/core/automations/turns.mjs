import { runBackendTurn } from '../voice/turn-runner.mjs';
import { describeTurnFailure } from '../voice/turn-failure.mjs';

/** Turns a routine starts belong to the Gate, not to a phone. */
export const AUTOMATION_CALLER_ID = 'gate:automations';

const OPEN_CHAT_MS = 30_000;
const CANCEL_WAIT_MS = 1_000;
const OPEN_CHAT_FAILURE = 'The Bot did not open a chat for this step.';

/**
 * The journaled turn path chat already uses, called in-process.
 *
 * `start` writes the journal before the Bot is asked and returns once that ask
 * is in flight. `waiting` is true only when a pending approval or question
 * names this step's session. An approval with no session id does not pause
 * the step's clock, because it cannot be told apart from someone else's.
 */
export function createAutomationTurns({
  journal,
  resolveBackend,
  approvals = null,
  questions = null,
  runTurn = runBackendTurn,
  callerId = AUTOMATION_CALLER_ID,
  openTimeoutMs = OPEN_CHAT_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  if (!journal) throw new Error('Automation turns require a journal');
  if (typeof resolveBackend !== 'function') throw new Error('Automation turns require a backend');

  const inflight = new Map();
  const pendingTurns = new Map();

  function pending(sessionId) {
    if (!sessionId) return false;
    const approvalRows = typeof approvals?.list === 'function' ? approvals.list() : [];
    const questionRows = typeof questions?.list === 'function' ? questions.list() : [];
    const named = (row) => row?.runId === sessionId || row?.sessionId === sessionId;
    return approvalRows.some(named) || questionRows.some((row) => row?.sessionId === sessionId);
  }

  function present(meta) {
    if (!meta) return { state: 'gone' };
    const sessionId = typeof meta.sessionId === 'string' && meta.sessionId ? meta.sessionId : undefined;
    const text = typeof meta.text === 'string' ? meta.text : '';
    if (meta.status === 'running') {
      return { state: 'running', text, sessionId, waiting: pending(sessionId) };
    }
    if (meta.status === 'done') {
      return { state: 'answered', text, sessionId, finishedAt: meta.finishedAt ?? undefined };
    }
    const message = meta.error?.message
      || (meta.status === 'cancelled' ? 'Cancelled' : meta.status === 'interrupted' ? 'Interrupted' : 'Failed');
    return {
      state: 'failed',
      text,
      error: message,
      sessionId,
      finishedAt: meta.finishedAt ?? undefined,
      cancelled: meta.status === 'cancelled',
    };
  }

  function openChat(backend, title) {
    let abandoned = false;
    let timer = null;
    return new Promise((resolve, reject) => {
      timer = setTimer(() => {
        abandoned = true;
        reject(Object.assign(new Error(OPEN_CHAT_FAILURE), { status: 504 }));
      }, openTimeoutMs);
      timer?.unref?.();
      Promise.resolve()
        .then(() => backend.createSession({ title }))
        .then((value) => {
          if (timer) clearTimer(timer);
          timer = null;
          if (abandoned) return;
          resolve(value);
        }, (error) => {
          if (timer) clearTimer(timer);
          timer = null;
          if (abandoned) return;
          reject(error);
        });
    });
  }

  async function start({ botId, backendId, title, text, turnId } = {}) {
    const resolved = await resolveBackend({ botId, backendId });
    const backend = resolved?.backend;
    if (!backend || typeof backend.createSession !== 'function') {
      throw Object.assign(new Error('No chat backend is attached to this Gate'), { status: 404 });
    }
    const opened = await openChat(backend, title);
    const sessionId = opened?.id;
    if (!sessionId) throw new Error(OPEN_CHAT_FAILURE);
    const handle = journal.begin({
      callerId,
      turnId,
      sessionId,
      backendId: resolved.backendId ?? backendId ?? null,
      botId: resolved.botId ?? botId ?? null,
    });
    const controller = new AbortController();
    inflight.set(turnId, controller);
    const pendingTurn = Promise.resolve()
      .then(() => runTurn(backend, sessionId, { text }, {
        signal: controller.signal,
        onChunk: (data) => handle.append(data),
        unattended: true,
        noteAs: { environmentId: resolved.backendId ?? backendId, botId: resolved.botId ?? botId, owner: callerId },
      }))
      .then((outcome) => {
        if (outcome?.aborted || controller.signal.aborted) handle.finish('cancelled');
        else if (!outcome?.hasContent) {
          handle.finish('failed', {
            error: {
              message: 'The backend completed the turn with no assistant content.',
              code: 'empty_turn',
            },
          });
        } else handle.finish('done');
      })
      .catch((error) => {
        if (controller.signal.aborted) handle.finish('cancelled');
        else {
          // The Results line names the actionable failure in its own words,
          // whether the turn was signed out or stopped for acting unasked.
          const failure = describeTurnFailure(error, { backend: resolved.backendId ?? backendId ?? undefined });
          const actionable = failure.code === 'backend_signed_out' || failure.code === 'acted_without_asking';
          handle.finish('failed', {
            error: {
              message: actionable ? failure.message : (error?.message || 'Failed'),
              code: typeof error?.code === 'string' ? error.code : 'backend_error',
            },
          });
        }
      })
      .finally(() => {
        if (inflight.get(turnId) === controller) inflight.delete(turnId);
      });
    pendingTurns.set(turnId, pendingTurn);
    pendingTurn.catch(() => {}).finally(() => {
      if (pendingTurns.get(turnId) === pendingTurn) pendingTurns.delete(turnId);
    });
    return { sessionId };
  }

  async function read(turnId) {
    return present(await journal.get(callerId, turnId));
  }

  async function cancel(turnId) {
    const controller = inflight.get(turnId);
    if (!controller) {
      const meta = await journal.get(callerId, turnId);
      if (meta?.status === 'running') throw new Error('The turn is still running.');
      return;
    }
    controller.abort();
    const job = pendingTurns.get(turnId);
    if (!job) return;
    // The abort is the ask. A Bot that ignores it must not hold the routine's
    // lane: wait at most a second for a clean ending, then let the runner's
    // grace decide.
    let timer = null;
    let settled = false;
    await new Promise((resolve) => {
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimer(timer);
        timer = null;
        resolve();
      };
      timer = setTimer(finish, CANCEL_WAIT_MS);
      timer?.unref?.();
      job.then(finish, finish);
    });
  }

  return { start, read, cancel };
}
