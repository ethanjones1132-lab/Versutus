/**
 * Connect OpenCode 2 question forms to the Gate question inbox.
 *
 * OpenCode remains authoritative: only forms whose metadata kind is
 * "question" become questions, decisions are forwarded to the exact native
 * form they were opened for, and a native resolution withdraws the record.
 */
const REFUSED_MESSAGE = 'This question could not be shown on the phone. Ask it in your reply instead.';
const VOICE_MESSAGE = 'The operator is on a voice call. Ask this question in your spoken reply and wait for the answer.';

function formMode(field) {
  if (field?.type === 'multiselect') return 'multiple';
  if (field?.type === 'string') {
    return Array.isArray(field.options) && field.options.length > 0 ? 'single' : 'text';
  }
  return 'text';
}

function formPrompts(form) {
  const fields = Array.isArray(form?.fields) ? form.fields : [];
  return fields.map((field) => ({
    key: field?.key,
    header: field?.title ?? '',
    text: field?.description ?? '',
    mode: formMode(field),
    allowCustom: field?.custom === true,
    options: Array.isArray(field?.options)
      ? field.options.map((option) => ({
          label: option?.label,
          description: typeof option?.description === 'string' ? option.description : '',
        }))
      : [],
  }));
}

export function createOpenCodeQuestionBridge({
  questions = null,
  backendId,
  environmentId = backendId,
} = {}) {
  const byNativeId = new Map();
  // Order every question form was first seen in, so a pending snapshot only
  // judges forms that existed before the snapshot was requested.
  let sequence = 0;
  const seenAt = new Map();
  const voiceTurns = new Map();
  const watchers = new Set();
  let transport = null;

  const notify = (phase, sessionId, requestId) => {
    for (const watcher of watchers) {
      try {
        watcher({ phase, sessionId, requestId });
      } catch {
        /* a watcher must never break the question it is watching */
      }
    }
  };

  function openQuestion(form, sessionId, botId) {
    if (!questions || typeof questions.open !== 'function') return null;
    const formId = form.id;
    let record = null;
    record = questions.open({
      adapterId: 'opencode',
      nativeId: formId,
      backendId: backendId ?? environmentId ?? null,
      environmentId: environmentId ?? null,
      botId: botId ?? null,
      sessionId,
      title: form.title ?? '',
      prompts: formPrompts(form),
      reply: async (answer) => {
        if (typeof transport?.reply !== 'function') {
          throw new Error('OpenCode question reply handler is unavailable');
        }
        await transport.reply(sessionId, formId, answer);
      },
      cancel: async (message) => {
        if (typeof transport?.cancel !== 'function') {
          throw new Error('OpenCode question cancel handler is unavailable');
        }
        await transport.cancel(sessionId, formId, message);
      },
      onSettle: () => {
        const owner = byNativeId.get(formId);
        if (owner && (!record || owner.questionId === record.questionId)) {
          byNativeId.delete(formId);
          seenAt.delete(formId);
        }
        notify('settle', sessionId, formId);
      },
    });
    if (!record) return null;
    byNativeId.set(formId, { questionId: record.questionId, sessionId, botId: botId ?? null });
    notify('open', sessionId, formId);
    return record;
  }

  async function cancelUnopened(sessionId, formId, message) {
    const attempt = seenAt.get(formId);
    // The agent is blocked on this form until the cancel lands, so the turn
    // waiting on it is held the same way an open card holds it.
    notify('open', sessionId, formId);
    try {
      if (typeof transport?.cancel !== 'function') {
        throw new Error('OpenCode question cancel handler is unavailable');
      }
      await transport.cancel(sessionId, formId, message);
    } catch {
      // Still open on the server with no record to time it out: forget the
      // sighting, so the next event or snapshot tries again.
      if (seenAt.get(formId) === attempt) seenAt.delete(formId);
    } finally {
      notify('settle', sessionId, formId);
    }
  }

  async function admitForm(form, sessionId, botId) {
    const formId = form.id;
    if (seenAt.has(formId) || byNativeId.has(formId)) return;
    seenAt.set(formId, ++sequence);
    if (voiceTurns.has(sessionId)) {
      await cancelUnopened(sessionId, formId, VOICE_MESSAGE);
      return;
    }
    const record = openQuestion(form, sessionId, botId);
    if (!record) await cancelUnopened(sessionId, formId, REFUSED_MESSAGE);
  }

  async function asked(event, botId = null) {
    const form = event?.data?.form ?? event?.properties?.form;
    if (!form || typeof form !== 'object') return;
    if (form.metadata?.kind !== 'question') return;
    const formId = form.id;
    const sessionId = form.sessionID;
    if (typeof formId !== 'string' || !formId || typeof sessionId !== 'string' || !sessionId) return;
    await admitForm(form, sessionId, botId);
  }

  function resolved(event) {
    const data = event?.data?.id !== undefined || event?.data?.sessionID !== undefined
      ? event.data
      : event?.properties ?? event?.data ?? {};
    const formId = data.id;
    if (typeof formId !== 'string' || !formId) return;
    const owner = byNativeId.get(formId);
    if (!owner) {
      if (seenAt.has(formId)) seenAt.delete(formId);
      return;
    }
    if (typeof data.sessionID === 'string' && data.sessionID && data.sessionID !== owner.sessionId) return;
    questions?.withdraw?.(owner.questionId);
  }

  /** The point a pending snapshot is requested at; pass it back to reconcile. */
  function mark() {
    return sequence;
  }

  function reconcile(sessionId, forms, botId = null, asOf = sequence) {
    if (!Array.isArray(forms)) return;
    const pending = new Set();
    for (const form of forms) {
      if (!form || typeof form !== 'object') continue;
      const formId = form.id;
      if (typeof formId === 'string') pending.add(formId);
      if (form.metadata?.kind !== 'question') continue;
      if (typeof formId !== 'string' || !formId) continue;
      const ownerSessionId = typeof form.sessionID === 'string' && form.sessionID ? form.sessionID : sessionId;
      if (ownerSessionId !== sessionId) continue;
      void admitForm(form, sessionId, botId).catch(() => undefined);
    }
    for (const [formId, owner] of [...byNativeId]) {
      if (owner.sessionId !== sessionId || pending.has(formId)) continue;
      if ((seenAt.get(formId) ?? Infinity) > asOf) continue;
      questions?.withdraw?.(owner.questionId);
    }
  }

  function watch(watcher) {
    if (typeof watcher !== 'function') return () => {};
    watchers.add(watcher);
    return () => { watchers.delete(watcher); };
  }

  function registerVoiceTurn(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return () => {};
    const token = Symbol('voice-turn');
    const tokens = voiceTurns.get(sessionId) ?? new Set();
    tokens.add(token);
    voiceTurns.set(sessionId, tokens);
    return () => {
      tokens.delete(token);
      if (tokens.size === 0 && voiceTurns.get(sessionId) === tokens) voiceTurns.delete(sessionId);
    };
  }

  function endSession(sessionId) {
    for (const [, owner] of [...byNativeId]) {
      if (owner.sessionId === sessionId) questions?.withdraw?.(owner.questionId);
    }
  }

  function close() {
    for (const [, owner] of [...byNativeId]) questions?.withdraw?.(owner.questionId);
    seenAt.clear();
    voiceTurns.clear();
  }

  return {
    asked,
    resolved,
    reconcile,
    mark,
    watch,
    registerVoiceTurn,
    endSession,
    close,
    setTransport(next) {
      transport = next ?? null;
    },
  };
}
