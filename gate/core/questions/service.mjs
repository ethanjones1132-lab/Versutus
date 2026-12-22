// ─── Agent questions: in-memory service ────────────────────────────
// One open question per native form. The Gate holds the wire record and the
// native reply/cancel callbacks only in memory: nothing is written to disk and
// neither prompt text nor answers are logged. The phone's decision is forwarded
// verbatim; the Gate never picks an answer itself.

import { randomBytes } from 'node:crypto';

export const QUESTION_DEADLINE_MS = 25 * 60 * 1000;
const EXPIRY_RETRY_MS = 30_000;
export const QUESTION_EXPIRED_MESSAGE = 'Nobody answered in time.';
export const QUESTION_DECLINED_MESSAGE = 'The operator declined to answer.';

const MAX_PROMPTS = 8;
const MAX_OPTIONS = 12;
const MAX_TITLE = 80;
const MAX_HEADER = 80;
const MAX_TEXT = 2000;
const MAX_LABEL = 200;
const MAX_TYPED_ANSWER = 2000;
const MAX_DESCRIPTION_DISPLAY = 500;
const MODES = new Set(['single', 'multiple', 'text']);

function questionError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function displayDescription(value) {
  return typeof value === 'string' ? value.slice(0, MAX_DESCRIPTION_DISPLAY) : '';
}

export class QuestionService {
  constructor({ now = Date.now, deadlineMs = QUESTION_DEADLINE_MS, onOpen = () => {} } = {}) {
    this.now = now;
    this.deadlineMs = deadlineMs;
    this.onOpen = onOpen;
    this.closed = false;
    this.pending = new Map();
  }

  /** Validate and project prompts onto the wire shape; null means refused. */
  #prompts(prompts) {
    if (!Array.isArray(prompts) || prompts.length === 0 || prompts.length > MAX_PROMPTS) return null;
    const keys = new Set();
    const wire = [];
    for (const prompt of prompts) {
      if (!prompt || typeof prompt !== 'object') return null;
      const { key, header, text, mode, allowCustom, options } = prompt;
      if (typeof key !== 'string' || !key || keys.has(key)) return null;
      if (typeof header !== 'string' || header.length > MAX_HEADER) return null;
      if (typeof text !== 'string' || text.length > MAX_TEXT) return null;
      if (!MODES.has(mode)) return null;
      if (!Array.isArray(options) || options.length > MAX_OPTIONS) return null;
      const wireOptions = [];
      for (const option of options) {
        if (!option || typeof option !== 'object') return null;
        if (typeof option.label !== 'string' || option.label.length > MAX_LABEL) return null;
        wireOptions.push({ label: option.label, description: displayDescription(option.description) });
      }
      keys.add(key);
      wire.push({
        key,
        header,
        text,
        mode,
        allowCustom: allowCustom === true,
        options: wireOptions,
      });
    }
    return wire;
  }

  open({ backendId, environmentId, botId = null, sessionId, title, prompts, reply, cancel, onSettle } = {}) {
    if (this.closed) return null;
    if (typeof title !== 'string' || title.length > MAX_TITLE) return null;
    const wirePrompts = this.#prompts(prompts);
    if (!wirePrompts) return null;

    const now = this.now();
    const questionId = randomBytes(8).toString('hex');
    const record = {
      questionId,
      backendId: backendId ?? null,
      environmentId: environmentId ?? null,
      botId: botId ?? null,
      sessionId: sessionId ?? null,
      title,
      createdAt: new Date(now).toISOString(),
      deadlineAt: new Date(now + this.deadlineMs).toISOString(),
      prompts: wirePrompts,
    };
    const entry = {
      record, reply, cancel, onSettle,
      deadline: now + this.deadlineMs,
      timer: null, deciding: false, withdrawn: false, settled: false,
    };
    this.pending.set(questionId, entry);
    entry.timer = setTimeout(() => { void this.#expire(entry); }, Math.max(0, this.deadlineMs));
    entry.timer.unref?.();
    try { this.onOpen(record); } catch { /* observer only */ }
    return record;
  }

  get(questionId) {
    return this.pending.get(questionId)?.record ?? null;
  }

  list() {
    return [...this.pending.values()].map((entry) => entry.record);
  }

  #validAnswer(entry, answer) {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return false;
    const prompts = entry.record.prompts;
    if (Object.keys(answer).length !== prompts.length) return false;
    for (const prompt of prompts) {
      if (!Object.hasOwn(answer, prompt.key)) return false;
      const value = answer[prompt.key];
      if (prompt.mode === 'single') {
        if (typeof value !== 'string' || value.length > MAX_TYPED_ANSWER) return false;
        if (prompt.options.some((option) => option.label === value)) continue;
        if (prompt.allowCustom && value.length > 0) continue;
        return false;
      }
      if (prompt.mode === 'multiple') {
        if (!Array.isArray(value) || value.length === 0) return false;
        if (new Set(value).size !== value.length) return false;
        let custom = 0;
        for (const item of value) {
          if (typeof item !== 'string' || item.length === 0 || item.length > MAX_TYPED_ANSWER) return false;
          if (prompt.options.some((option) => option.label === item)) continue;
          if (!prompt.allowCustom || ++custom > 1) return false;
        }
        continue;
      }
      // text: one non-empty typed string.
      if (typeof value !== 'string' || value.length === 0 || value.length > MAX_TYPED_ANSWER) return false;
    }
    return true;
  }

  async answer(questionId, answer) {
    const entry = this.pending.get(questionId);
    if (!entry) throw questionError(`Unknown question "${questionId}"`, 404, 'unknown_question');
    if (entry.deciding) {
      throw questionError('Question decision is already being forwarded', 409, 'question_decision_in_progress');
    }
    if (!this.#validAnswer(entry, answer)) {
      throw questionError('Invalid answer for question', 400, 'invalid_question_answer');
    }
    entry.deciding = true;
    try {
      await entry.reply?.(answer);
    } catch (error) {
      entry.deciding = false;
      if (error?.status === 404) {
        this.#settle(entry, 'resolved');
        throw questionError(`Unknown question "${questionId}"`, 404, 'unknown_question');
      }
      this.#afterFailedDecision(entry);
      throw error;
    }
    entry.deciding = false;
    // A withdraw that arrived while the reply was in flight loses to a successful reply.
    return this.#settle(entry, 'answered');
  }

  async decline(questionId) {
    const entry = this.pending.get(questionId);
    if (!entry) throw questionError(`Unknown question "${questionId}"`, 404, 'unknown_question');
    if (entry.deciding) {
      throw questionError('Question decision is already being forwarded', 409, 'question_decision_in_progress');
    }
    entry.deciding = true;
    try {
      await entry.cancel?.(QUESTION_DECLINED_MESSAGE);
    } catch (error) {
      entry.deciding = false;
      if (error?.status === 404) {
        this.#settle(entry, 'resolved');
        throw questionError(`Unknown question "${questionId}"`, 404, 'unknown_question');
      }
      this.#afterFailedDecision(entry);
      throw error;
    }
    entry.deciding = false;
    return this.#settle(entry, 'declined');
  }

  /** Settled elsewhere (e.g. OpenCode reported form.replied/cancelled): no native call. */
  withdraw(questionId) {
    const entry = this.pending.get(questionId);
    if (!entry) return null;
    if (entry.deciding) {
      entry.withdrawn = true;
      return null;
    }
    return this.#settle(entry, 'resolved');
  }

  close() {
    this.closed = true;
    for (const entry of [...this.pending.values()]) this.#settle(entry, 'restarted');
  }

  /** A forward failed: a withdrawal or a deadline that waited on it applies now. */
  #afterFailedDecision(entry) {
    if (entry.withdrawn) this.#settle(entry, 'resolved');
    else if (this.now() >= entry.deadline) void this.#expire(entry);
  }

  #retryExpiry(entry) {
    if (entry.settled) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => { void this.#expire(entry); }, EXPIRY_RETRY_MS);
    entry.timer.unref?.();
  }

  async #expire(entry) {
    if (entry.settled || entry.deciding) return;
    entry.deciding = true;
    try {
      await entry.cancel?.(QUESTION_EXPIRED_MESSAGE);
    } catch (error) {
      entry.deciding = false;
      // A timer has no caller to rethrow to. The agent has not been told, so the
      // question stays open and the expiry is tried again.
      if (error?.status === 404 || entry.withdrawn) this.#settle(entry, 'resolved');
      else this.#retryExpiry(entry);
      return;
    }
    entry.deciding = false;
    this.#settle(entry, entry.withdrawn ? 'resolved' : 'expired');
  }

  #settle(entry, state) {
    if (entry.settled) return null;
    entry.settled = true;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (this.pending.get(entry.record.questionId) === entry) {
      this.pending.delete(entry.record.questionId);
    }
    try { entry.onSettle?.(state); } catch { /* observer only */ }
    return { questionId: entry.record.questionId, state };
  }
}
