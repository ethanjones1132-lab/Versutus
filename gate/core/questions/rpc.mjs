// ─── Agent question RPC ────────────────────────────────────────────
// Same caller rules as approvals/rpc.mjs: a paired device or the Gate's own
// bootstrap token; an optional claim that disagrees with the question's owner
// is refused before anything is forwarded to the backend.

function requireDevice(ctx) {
  const deviceId = ctx?.deviceId;
  if (typeof deviceId === 'string' && deviceId.length > 0) return deviceId;
  if (ctx?.bootstrap === true) return 'bootstrap';
  const error = new Error('A paired device grant is required');
  error.status = 403;
  error.code = 'pairing_required';
  throw error;
}

function rpcError(message, status, code) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

function checkClaims(params, record) {
  for (const field of ['backendId', 'environmentId', 'botId', 'sessionId']) {
    if (params[field] !== undefined && params[field] !== record[field]) {
      throw rpcError(`Question ${field} does not match its owner`, 403, 'question_owner_mismatch');
    }
  }
}

function lookup(questions, params) {
  const id = typeof params.questionId === 'string' ? params.questionId.trim() : '';
  if (!id) throw rpcError('questionId is required', 400, 'invalid_request');
  if (!questions || typeof questions.get !== 'function') {
    throw rpcError('This Gate cannot answer questions.', 501, 'questions_unavailable');
  }
  const record = questions.get(id);
  if (!record) throw rpcError(`Unknown question "${id}"`, 404, 'unknown_question');
  return { id, record };
}

export function createQuestionRpc({ questions = null } = {}) {
  const methods = {
    'questions.pending': async (_params, ctx) => {
      requireDevice(ctx);
      return { questions: typeof questions?.list === 'function' ? questions.list() : [] };
    },

    'question.answer': async (params = {}, ctx) => {
      requireDevice(ctx);
      const { id, record } = lookup(questions, params);
      checkClaims(params, record);
      return questions.answer(id, params.answer);
    },

    'question.decline': async (params = {}, ctx) => {
      requireDevice(ctx);
      const { id, record } = lookup(questions, params);
      checkClaims(params, record);
      return questions.decline(id);
    },
  };

  return { methods };
}
