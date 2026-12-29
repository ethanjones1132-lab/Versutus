/**
 * What a Planning turn changed in a tool's own settings, chat by chat, so
 * leaving Planning can put it back. The Gate passes one kept on disk
 * (chat-modes.mjs); a backend made without one remembers while it lives.
 */
export function memoryPlan() {
  const kept = new Map();
  return {
    get: (sessionId) => kept.get(sessionId),
    async set(sessionId, value) {
      if (value === null) kept.delete(sessionId);
      else kept.set(sessionId, value);
    },
  };
}
