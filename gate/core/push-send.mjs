const SEND_URL = 'https://exp.host/--/api/v2/push/send';
const RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const SEND_CHUNK_SIZE = 100;
const RECEIPTS_CHUNK_SIZE = 1000;
// A push is a best-effort notice, never something a turn or a run waits on: a
// stalled or half-open endpoint must fail the send, not hold the notifier — and
// the dedupe slot it claimed — forever. Overridable so a test can shrink it.
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

function timeoutError(url, timeoutMs) {
  const error = new Error(`Expo Push API request to ${url} timed out after ${timeoutMs}ms`);
  error.name = 'PushSendTimeoutError';
  error.code = 'PUSH_SEND_TIMEOUT';
  return error;
}

function errorResult(error) {
  return { ok: false, error };
}

function normalizeTickets(payload) {
  if (!payload || typeof payload !== 'object') return [];
  if (Array.isArray(payload.data)) return payload.data;
  return payload.data && typeof payload.data === 'object' ? [payload.data] : [];
}

function tokensForMessage(message) {
  const to = message?.to;
  if (typeof to === 'string') return [to];
  return Array.isArray(to) ? to.filter((token) => typeof token === 'string') : [];
}

function isDeviceNotRegistered(ticket) {
  return ticket?.details?.error === 'DeviceNotRegistered';
}

async function postJson(fetchImpl, url, body, timeoutMs) {
  const controller = new AbortController();
  const timedOut = timeoutError(url, timeoutMs);
  let timer = null;
  // The deadline races the request, so a transport that ignores the signal (a
  // half-open socket stuck below fetch, or a test's fetch that never settles)
  // still fails the send on time; aborting the controller is what releases the
  // real connection. The timer is cleared on any settle, so a healthy send
  // never leaves a stray handle.
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(timedOut);
      controller.abort();
    }, timeoutMs);
  });
  let response;
  try {
    response = await Promise.race([
      Promise.resolve().then(() => fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal,
      })),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const text = typeof response.text === 'function' ? await response.text().catch(() => '') : '';
    throw new Error(text || `Expo Push API responded with ${response.status}`);
  }
  return response.json();
}

export function createPushSend({ fetchImpl = globalThis.fetch, requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = {}) {
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl must be a function');
  if (!Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new Error('requestTimeoutMs must be a positive number of milliseconds');
  }

  // `ticketTokens` maps a ticket id to the expo push token it was sent for
  // (as returned by send): a receipt names a ticket id, but the store prunes
  // by push token, so the id must be translated back before removeByToken.
  async function collectReceipts(ticketIds = [], ticketTokens = null) {
    const ids = [...new Set((Array.isArray(ticketIds) ? ticketIds : []).filter((id) => typeof id === 'string' && id))];
    if (ids.length === 0) return { ok: true, receipts: [], deadTokens: [] };

    const tokenForTicket = (id) => {
      const token = ticketTokens && typeof ticketTokens === 'object' ? ticketTokens[id] : null;
      return typeof token === 'string' && token ? token : null;
    };

    try {
      const receipts = [];
      const deadTokens = [];
      for (let index = 0; index < ids.length; index += RECEIPTS_CHUNK_SIZE) {
        const chunk = ids.slice(index, index + RECEIPTS_CHUNK_SIZE);
        const payload = await postJson(fetchImpl, RECEIPTS_URL, { ids: chunk }, requestTimeoutMs);
        if (payload?.errors?.length) throw new Error(payload.errors.map((entry) => entry.message ?? entry.code).filter(Boolean).join('; ') || 'Expo receipt request failed');
        const byId = payload?.data && typeof payload.data === 'object' && !Array.isArray(payload.data) ? payload.data : {};
        for (const id of chunk) {
          const receipt = byId[id];
          if (!receipt) continue;
          receipts.push({ id, ...receipt });
          if (receipt?.details?.error === 'DeviceNotRegistered') {
            const token = tokenForTicket(id);
            if (token) deadTokens.push(token);
          }
        }
      }
      return { ok: true, receipts, deadTokens: [...new Set(deadTokens)] };
    } catch (error) {
      return errorResult(error);
    }
  }

  // Expo produces receipts asynchronously (its docs say to wait at least
  // ~15 minutes), so collecting them inline would find nothing and cost a
  // second round trip per notification. The caller schedules the receipt
  // collection; send() only reports what the tickets themselves say. The
  // ticket-to-token map rides along so the deferred collection can translate
  // receipt ticket ids back to the push tokens the store prunes by.
  async function send(messages = []) {
    const list = Array.isArray(messages) ? messages : [];
    const tickets = [];
    const ticketTokens = {};
    const deadTokens = [];
    // Zero-based index of the chunk being sent. On failure it names the chunk
    // that failed; `delivered` (the number of messages already accepted by
    // Expo) is exactly that chunk's offset into `list`, so a caller can retry
    // only the remainder.
    let chunkIndex = -1;
    try {
      for (let index = 0; index < list.length; index += SEND_CHUNK_SIZE) {
        chunkIndex += 1;
        const chunk = list.slice(index, index + SEND_CHUNK_SIZE);
        const payload = await postJson(fetchImpl, SEND_URL, chunk, requestTimeoutMs);
        if (payload?.errors?.length) throw new Error(payload.errors.map((entry) => entry.message ?? entry.code).filter(Boolean).join('; ') || 'Expo send request failed');
        const chunkTickets = normalizeTickets(payload);
        chunk.forEach((message, messageIndex) => {
          const ticket = chunkTickets[messageIndex] ?? { status: 'error', message: 'Expo returned no ticket for this message' };
          tickets.push(ticket);
          const tokens = tokensForMessage(message);
          if (typeof ticket?.id === 'string' && ticket.id && tokens.length > 0) {
            ticketTokens[ticket.id] = tokens[0];
          }
          if (isDeviceNotRegistered(ticket)) deadTokens.push(...tokens);
        });
      }

      return {
        ok: true,
        tickets,
        ticketTokens,
        receipts: [],
        deadTokens: [...new Set(deadTokens)],
      };
    } catch (error) {
      // A later chunk's failure must not erase what earlier chunks already
      // delivered. Expo accepted those messages, so their tickets and
      // ticket-to-token map are the only handle the deferred receipt
      // collection has to prune devices that later report DeviceNotRegistered;
      // returning a bare { ok: false } dropped them on the floor. The batch is
      // still reported as failed so a caller retries the remainder.
      return {
        ok: false,
        error,
        tickets,
        ticketTokens,
        receipts: [],
        deadTokens: [...new Set(deadTokens)],
        delivered: tickets.length,
        failedChunk: chunkIndex,
      };
    }
  }

  return { send, collectReceipts };
}
