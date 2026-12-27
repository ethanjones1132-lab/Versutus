/**
 * Hermes as a chat backend — SPIKE.
 *
 * Hermes runs as a long-lived HTTP service and already owns sessions, a model
 * catalog, toolsets, skills and a full agentic run API. This maps that surface
 * onto the same backend interface the CLI environments implement, so the Gate
 * can front Hermes the way it fronts opencode/codex/claude-code and the app
 * sees one dialect instead of two gateways.
 *
 * Two things make this cheaper than it looks:
 *   - Hermes session objects are already almost exactly the shape the app
 *     parses (the app's `HermesSession` type was modelled on them).
 *   - Sessions live under `/api/sessions`, while models/runs live under `/v1`.
 *     That split is not a typo; it is what `/v1/capabilities` advertises.
 *
 * Verified against Hermes 0.20.3.
 */

import { mkdir, readFile } from 'node:fs/promises';
import { hermesCatalogModel } from '../../usage/effort.mjs';
import { join } from 'node:path';

import { writeFileAtomic } from '../../atomic-file.mjs';
import { runCli } from '../adapters/shared.mjs';
import { createBotArgs, ensureDistinctListenKey, validateBotId } from '../hermes-bot-create.mjs';
import { upsertProfileDescription, withBotEditRollback } from '../hermes-bot-edit.mjs';
import { clearRememberedLeftover, nothingThere, oneAtATime, removeLeftover } from '../hermes-bot-leftovers.mjs';
import { removeModelPins } from '../hermes-config-edit.mjs';
import {
  getHermesBot,
  listHermesBots,
  parseMultiplexEnabled,
  readHermesMemory,
  readHermesSoul,
  toPublicBot,
  writeHermesMemory,
} from '../hermes-profiles.mjs';

/** Hermes sessions are already gateway-shaped; fill only what may be absent. */
export function toGatewaySession(session) {
  return {
    id: session.id,
    source: session.source ?? 'hermes',
    user_id: session.user_id ?? null,
    model: session.model ?? null,
    title: session.title ?? null,
    // Hermes reports seconds as a float; the app expects milliseconds.
    started_at: toMillis(session.started_at),
    ended_at: session.ended_at == null ? null : toMillis(session.ended_at),
    end_reason: session.end_reason ?? null,
    message_count: session.message_count ?? 0,
    tool_call_count: session.tool_call_count ?? 0,
    input_tokens: session.input_tokens ?? 0,
    output_tokens: session.output_tokens ?? 0,
    cache_read_tokens: session.cache_read_tokens ?? 0,
    cache_write_tokens: session.cache_write_tokens ?? 0,
    reasoning_tokens: session.reasoning_tokens ?? 0,
    estimated_cost_usd: session.estimated_cost_usd ?? null,
    actual_cost_usd: session.actual_cost_usd ?? null,
    api_call_count: session.api_call_count ?? 0,
    parent_session_id: session.parent_session_id ?? null,
    last_active: toMillis(session.last_active ?? session.started_at),
    preview: session.preview ?? session.title ?? null,
    has_system_prompt: Boolean(session.has_system_prompt),
    has_model_config: Boolean(session.has_model_config),
  };
}

function toMillis(value) {
  if (typeof value !== 'number') return Date.now();
  // Hermes emits epoch seconds; anything already past this bound is millis.
  return value > 1e12 ? value : Math.round(value * 1000);
}

/** Hermes message content is a plain string; the app wants text parts. */
export function toGatewayMessage(message) {
  const content = typeof message.content === 'string' && message.content
    ? [{ type: 'text', text: message.content }]
    : [];
  const toolCalls = Array.isArray(message.tool_calls)
    ? message.tool_calls.map((call) => ({
        name: call.function?.name ?? call.name ?? 'tool',
        status: 'complete',
        id: call.id ?? message.tool_call_id ?? undefined,
      }))
    : [];

  return {
    id: String(message.id),
    role: message.role ?? 'assistant',
    content,
    timestamp: toMillis(message.timestamp),
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
  };
}

/**
 * Hermes tells the model behind its API to assume plain text and use no
 * markdown, because it cannot know what draws the reply. Versutus does. Sent
 * with each turn and laid over Hermes' own prompt, never saved in the chat. A
 * spoken turn keeps the plain rule: nobody wants a table read aloud.
 */
export const DRAWN_REPLY = [
  'The person reads this reply in Versutus, a chat app that draws markdown, so ignore any instruction to assume plain text or avoid formatting.',
  'Use tables for comparisons, fenced code blocks with the language named for code and commands, and lists or short headings where they make a longer answer easier to read.',
  'Keep ordinary conversation in plain sentences.',
].join(' ');

/** Build a backend bound to a running Hermes API server. */
export function createHermesBackend({
  baseUrl,
  apiKey,
  fetchImpl = fetch,
  profilesHome,
  executablePath,
  botId = 'default',
  runCliImpl = runCli,
  // Injectable so the suite can prove the bound without waiting 25s per case.
  readTimeoutMs = 30_000,
  // All of a create's commands together. With ending a stuck one and clearing
  // up after it, this stays under the 180 s the phone waits.
  createBudgetMs = 160_000,
  rmImpl,
  removeRetryDelaysMs,
} = {}) {
  const root = String(baseUrl).replace(/\/+$/, '');

  async function call(path, init = {}) {
    const headers = { ...(init.headers ?? {}) };
    if (init.body) headers['Content-Type'] = 'application/json';
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const response = await fetchImpl(`${root}${path}`, { ...init, headers });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      let message = text || `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text);
        message = parsed?.error?.message ?? parsed?.detail ?? parsed?.message ?? message;
      } catch {
        // keep the raw text
      }
      const error = new Error(`hermes: ${message}`);
      error.status = response.status;
      throw error;
    }
    // Session and Routine deletes may succeed without a JSON body.
    const text = await response.text();
    if (text === '') return undefined;
    return JSON.parse(text);
  }

  /**
   * How long a metadata read may take before it is called a failure.
   *
   * Deliberately NOT applied to chat: a turn legitimately runs for minutes, and
   * bounding it would cut off real replies. This ceiling is for the small reads
   * a screen waits on — the session list, a single session — where hanging is
   * never the right answer.
   *
   * Observed 2026-08-26: with `state.db` at 4.8 GB, `GET /api/sessions?limit=200`
   * took 9–12 MINUTES and returned zero bytes while `/health` stayed 200. The
   * Gate had no timeout, so the app waited forever and showed a connected
   * gateway that could not list a single session.
   *
   * The ceiling is measured, not guessed. On that same idle host the app's own
   * page size costs ~11s (limit=200, 141 KB); the pathological case was two
   * orders of magnitude worse. 30s clears normal slowness with headroom while
   * still catching the failure decisively — a bound that tripped on ordinary
   * load would trade a hang for a lie.
   *
   * The metadata writes below share this ceiling: they hit the same
   * `state.db`, so a create or a delete in that state hangs exactly as a read
   * does. Opening Bot Chat creates a session, and creating or deleting a
   * Routine writes one, so each of those must fail honestly rather than wait.
   */
  const READ_TIMEOUT_MS = readTimeoutMs;

  /**
   * A metadata read that fails honestly instead of hanging. Any other error is
   * passed through untouched — only the timeout is reworded, because an
   * AbortError alone reads like a bug rather than a slow host.
   *
   * `timeoutMs` overrides the ceiling for the one caller that is not a screen:
   * the Gate's session index refills itself in the background, where a read
   * that needs 38 s is a read that SHOULD finish (measured 2026-10-01, cold,
   * 6.2 GB `state.db`). The screen bound still applies to every other caller,
   * and the Gate's own wait is the shorter one.
   */
  async function readCall(path, what, { timeoutMs = READ_TIMEOUT_MS } = {}) {
    try {
      return await call(path, { signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const aborted = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      if (!aborted) throw error;
      const timeout = new Error(
        `hermes did not answer "${what}" within ${Math.round(timeoutMs / 1000)}s — the host is reachable but its state database is not answering queries`,
      );
      timeout.code = 'backend_timeout';
      throw timeout;
    }
  }

  /**
   * A metadata write that fails honestly instead of hanging, using the same
   * ceiling as a read.
   *
   * A write is not a read in one way that matters: once it was sent, the host
   * may already have applied it. So a timeout aborts the request (including a
   * response body that never finishes) and reports that the outcome is
   * unknown — it never resends, because a second create would leave a duplicate
   * session or Routine behind and a second delete would hide the first one's
   * refusal. Every non-timeout failure is passed through untouched, refusals
   * included, so a 409 still says what Hermes said.
   *
   * Deliberately scoped to the four metadata writes below. Chat, runs, job
   * actions and Bot create/edit legitimately take longer and keep their own
   * bounds; a timeout there would trade a hang for a lie.
   */
  async function writeCall(path, init, what) {
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    try {
      return await call(path, { ...init, signal });
    } catch (error) {
      // `signal.aborted` catches one case the names alone do not: a refusal
      // whose error body never finishes is swallowed by `call`'s
      // `.catch(() => '')`, so it would otherwise surface as a bare HTTP
      // status. Past the ceiling the write is a timeout whatever came back.
      const aborted = signal.aborted || error?.name === 'TimeoutError' || error?.name === 'AbortError';
      if (!aborted) throw error;
      const timeout = new Error(
        `hermes did not answer "${what}" within ${Math.round(READ_TIMEOUT_MS / 1000)}s — the host is reachable but its state database is not answering queries; the request was aborted and may or may not have been applied`,
      );
      timeout.code = 'backend_timeout';
      throw timeout;
    }
  }

  /**
   * Whether the host runs its gateway as a profile multiplexer — true, false,
   * or null when there is no config to read. Named-prefix routing exists only
   * when this is on; with it off Hermes ignores `/p/<name>/` and serves the
   * default profile, so no named Bot is addressable no matter what key it
   * carries. Read once per backend: the file changes only with a restart.
   */
  let multiplexVerdict;
  async function hostMultiplexEnabled() {
    if (multiplexVerdict !== undefined) return multiplexVerdict;
    if (!profilesHome) {
      multiplexVerdict = null;
      return multiplexVerdict;
    }
    const text = await readFile(join(profilesHome, 'config.yaml'), 'utf8').catch(() => null);
    multiplexVerdict = text === null ? null : parseMultiplexEnabled(text);
    return multiplexVerdict;
  }

  /**
   * The session behind a "title already in use" refusal, or null when the
   * refusal was about something else. Hermes names the holder in the message;
   * a title scan of the newest page is the fallback for a wording change.
   */
  async function sessionForTakenTitle(error, title) {
    if (!/already in use/i.test(error?.message ?? '')) return null;
    const named = /session\s+([A-Za-z0-9_.:-]+)/i.exec(error.message)?.[1];
    if (named) {
      const found = await readCall(`/api/sessions/${encodeURIComponent(named)}`, `read session ${named}`).catch(() => null);
      const session = found?.session ?? found;
      if (session?.id) return toGatewaySession(session);
    }
    const listed = await readCall('/api/sessions?limit=200', 'find the session holding that title').catch(() => null);
    const match = (listed?.data ?? []).find((session) => session?.title === title);
    return match ? toGatewaySession(match) : null;
  }

  // Assigned by the returned backend below; `withProvider` is declared here
  // so both send paths share it and it reads the catalogue through the one
  // `listModels` the backend itself serves.
  let api;

  /**
   * The provider a bare model id needs, settled before anything is sent.
   *
   * Measured: a streamed model with no provider named is answered by the
   * DEFAULT model while the reply is labelled with the one asked for — a
   * pick silently ignored. Exactly one catalogue owner settles it; none or
   * several refuse in plain words (400, `model_needs_provider`) rather than
   * guess. A model already carrying its provider, `hermes-agent`, and no
   * model at all (group chats, handoffs) pass through untouched and read no
   * catalogue.
   */
  async function withProvider(model) {
    if (!model?.modelId || model.providerId || model.modelId === 'hermes-agent') return model;
    const catalog = await api.listModels();
    const offers = catalog.filter((entry) => entry.modelId === model.modelId);
    // One that is signed out cannot answer, so it is no rival to one that can.
    const ready = offers.filter((entry) => entry.available !== false);
    const owners = [...new Set(
      (ready.length > 0 ? ready : offers)
        .map((entry) => entry.providerId)
        .filter((providerId) => typeof providerId === 'string' && providerId),
    )];
    if (owners.length !== 1) {
      const error = new Error(
        `Pick the model again. More than one provider, or none, offers ${model.modelId}.`,
      );
      error.code = 'model_needs_provider';
      error.status = 400;
      throw error;
    }
    return { ...model, providerId: owners[0] };
  }

  api = {
    kind: 'hermes',
    supportsContentParts: true,

    async listSessions(limit, { timeoutMs, source } = {}) {
      // Without an explicit limit Hermes serves its own default page, so a
      // caller asking for more silently got less — and anything past that
      // window looked like it did not exist.
      // `source` narrows it to one kind of chat ('cron' for scheduled runs).
      const wanted = new URLSearchParams();
      if (typeof limit === 'number' && limit > 0) wanted.set('limit', String(limit));
      if (source) wanted.set('source', source);
      const query = wanted.size > 0 ? `?${wanted}` : '';
      const body = await readCall(`/api/sessions${query}`, 'list sessions', { timeoutMs });
      return (body.data ?? []).map(toGatewaySession);
    },

    /**
     * One session by id — `GET /api/sessions/{id}`, which Hermes answers in
     * ~0.1 s where the catalogue costs 3-38 s on a 6 GB `state.db`.
     *
     * The Gate's session RPC looks a session up by exact id, so this is the
     * difference between a tap that opens a thread and one that lists 200
     * sessions to find it (and calls the session missing when it is older than
     * the newest page).
     *
     * A 404 is a definite miss and says so by name: the app refuses a tap on
     * exactly that, while a timeout or a 5xx leaves the switch to proceed. Any
     * other failure is passed through untouched rather than reported as absence.
     */
    async getSession(sessionId) {
      try {
        const body = await readCall(`/api/sessions/${encodeURIComponent(sessionId)}`, `read session ${sessionId}`);
        const session = body?.session ?? body;
        return session?.id ? toGatewaySession(session) : null;
      } catch (error) {
        if (error?.status !== 404) throw error;
        const missing = new Error(`hermes: session ${sessionId} not found`);
        missing.code = 'unknown_session';
        missing.status = 404;
        throw missing;
      }
    },

    async createSession({ title, model, fresh } = {}) {
      const payload = {};
      if (title) payload.title = title;
      if (model?.modelId) payload.model = model.modelId;
      try {
        const body = await writeCall('/api/sessions', { method: 'POST', body: JSON.stringify(payload) }, 'create a session');
        // Create answers `{object, session}` rather than the session directly.
        return toGatewaySession(body.session ?? body);
      } catch (error) {
        // Hermes keeps session titles unique. Bot Chat is a Bot's one
        // canonical, permanent conversation, so a refused title means the
        // caller already has what it asked for — and once a Bot has more
        // sessions than a single page holds, the id named in the refusal is
        // the only way back to it. Without this, tapping such an agent
        // reported a failure and bounced back to the roster.
        const existing = title && !fresh ? await sessionForTakenTitle(error, title) : null;
        if (existing) return existing;
        throw error;
      }
    },

    async deleteSession(sessionId) {
      await writeCall(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }, 'delete a session');
    },

    /**
     * Hermes answers a bare `limit` with the OLDEST rows, so a call asking for
     * a run's last messages must pass `{ latest: true }` to send
     * `?limit=<n>&order=latest`. Callers that pass no options keep the existing
     * URL and slice, unchanged.
     */
    async listMessages(sessionId, limit, { latest = false } = {}) {
      const query = latest
        ? `?${new URLSearchParams({ limit: String(limit), order: 'latest' })}`
        : '';
      const body = await readCall(`/api/sessions/${encodeURIComponent(sessionId)}/messages${query}`, 'list messages');
      const mapped = (body.data ?? [])
        .map(toGatewayMessage)
        .filter((message) => message.content.length > 0 || message.tool_calls);
      return typeof limit === 'number' ? mapped.slice(-limit) : mapped;
    },

    async sendMessage(sessionId, { text, model, effort, source, includesHandoff, signal } = {}) {
      const resolved = await withProvider(model);
      const payload = { message: text, ...(source === 'voice' ? {} : { system_message: DRAWN_REPLY }) };
      if (resolved?.modelId) payload.model = resolved.modelId;
      if (resolved?.providerId) payload.provider = resolved.providerId;
      // Measured: a whole reply in a chat opened on another model answers on
      // the chat's model unless Hermes is told to hold to the pick. Both
      // halves are required — a lock on no model would name nothing to hold.
      if (resolved?.modelId && resolved?.providerId) payload.require_model_lock = true;
      if (typeof effort === 'string' && effort) payload.model_options = { reasoning_effort: effort };
      const body = await call(`/api/sessions/${encodeURIComponent(sessionId)}/chat`, {
        method: 'POST',
        signal,
        ...(source === 'voice' ? { headers: { 'X-Versutus-Turn-Source': 'voice' } } : {}),
        body: JSON.stringify(payload),
      });
      if ((source === 'voice' || includesHandoff) && ['error', 'failed', 'cancelled', 'interrupted'].includes(body.status)) {
        throw new Error('Hermes did not complete the turn.');
      }

      const content = body.message?.content;
      return {
        text: typeof content === 'string' ? content : '',
        message: {
          id: body.message?.id ? String(body.message.id) : `hermes-${Date.now()}`,
          role: body.message?.role ?? 'assistant',
          content: typeof content === 'string' && content ? [{ type: 'text', text: content }] : [],
        },
        usage: body.usage,
        // What actually ran. Hermes substitutes silently — a session with
        // history falls through `fallback_providers` and answers as a
        // different model, saying so only here (`model` vs `requested`).
        // Dropping it left the app showing the model the operator picked and
        // no way to learn otherwise.
        runtime: body.runtime ?? body.usage?.runtime,
      };
    },

    /**
     * `/v1/models` reports Hermes as a single `hermes-agent` entry -- true to
     * the OpenAI contract (Hermes *is* the model from a caller's view) but
     * useless for a picker. The real catalog is `/api/model/options`: the
     * providers Hermes can route to, each with its own model list.
     *
     * The provider's own facts travel with every row (`providerSource`,
     * `providerUserDefined`, `providerAliases`, `providerCurrent`) because
     * they are the only way to tell a provider the operator configured on
     * purpose from the built-in twin it replaces -- `kilo` shadows
     * `kilocode`, `opencode-go-session` shadows `opencode-go` and is the only
     * one that sends the session header the built-in now needs. Curation
     * (core/model-curation.mjs) reads those, not this file.
     */
    async listModels() {
      const body = await readCall('/api/model/options', 'list models');
      const catalog = body?.providers;
      const providers = Array.isArray(catalog)
        ? catalog
        : catalog && typeof catalog === 'object' ? Object.values(catalog) : [];

      const models = [];
      for (const provider of providers) {
        if (!provider || typeof provider !== 'object' || Array.isArray(provider)) continue;
        const providerId = provider.slug ?? provider.id ?? provider.name;
        if (typeof providerId !== 'string' || !providerId.trim() || !Array.isArray(provider.models)) continue;
        const providerName = typeof provider.name === 'string' ? provider.name : providerId;
        const available = provider.authenticated !== false;
        const aliases = Array.isArray(provider.aliases)
          ? provider.aliases.filter((alias) => typeof alias === 'string')
          : [];
        for (const entry of provider.models) {
          const parsed = hermesCatalogModel(entry);
          if (!parsed) continue;
          models.push({
            id: `${providerId}/${parsed.modelId}`,
            providerId,
            modelId: parsed.modelId,
            provider: providerName,
            label: `${providerName} · ${parsed.modelId}`,
            available,
            providerSource: typeof provider.source === 'string' ? provider.source : undefined,
            providerUserDefined: provider.is_user_defined === true,
            providerAliases: aliases,
            providerCurrent: provider.is_current === true,
            ...parsed.fields,
          });
        }
      }
      return models;
    },

    /**
     * Toolsets. The adapter declares the `tools` capability, so the Gate
     * advertises `tools: true` — which was a claim with nothing behind it: a
     * ready Tools tile over a command that could not run. This is what backs
     * the advertisement.
     */
    async listToolsets() {
      return readCall('/v1/toolsets', 'list toolsets');
    },

    async listSkills() {
      return readCall('/v1/skills', 'list skills');
    },

    async healthDetailed() {
      return readCall('/health/detailed', 'read diagnostics');
    },

    /**
     * Cron jobs. Hermes serves the full CRUD here and answers 200, but reports
     * `jobs_admin: false` on its own /v1/capabilities. The Gate advertises from
     * what it can observably proxy, not from that self-report.
     */
    async listJobs() {
      // Paused jobs are disabled on Hermes. Omitting them makes Pause look
      // like Delete and leaves the phone with no way to resume the routine.
      return readCall('/api/jobs?include_disabled=true', 'list cron jobs');
    },

    async createJob(body) {
      return writeCall('/api/jobs', { method: 'POST', body: JSON.stringify(body ?? {}) }, 'create a cron job');
    },

    async updateJob(jobId, body) {
      return writeCall(`/api/jobs/${encodeURIComponent(jobId)}`, {
        method: 'PATCH', body: JSON.stringify(body ?? {}),
      }, 'update a cron job');
    },

    async runJob(jobId) {
      return call(`/api/jobs/${encodeURIComponent(jobId)}/run`, { method: 'POST' });
    },

    async setJobPaused(jobId, paused) {
      const action = paused ? 'pause' : 'resume';
      return call(`/api/jobs/${encodeURIComponent(jobId)}/${action}`, { method: 'POST' });
    },

    async removeJob(jobId) {
      // Mirrors deleteSession's call shape and bound: same Hermes endpoint
      // style (DELETE on the bare /api/jobs/{id}), no body, a successful 2xx
      // resolves and a refusal surfaces as a thrown `hermes: <text>`.
      await writeCall(`/api/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' }, 'delete a cron job');
    },

    /**
     * Hermes exposes stop only on runs, not on a session chat turn. Left
     * unimplemented rather than faked: a no-op `abort` would tell the Gate a
     * turn was cancelled when it is still burning tokens upstream.
     */
    async abort() {
      throw new Error('hermes: session turns cannot be aborted; use the runs API');
    },

    /**
     * Agentic runs. This is the capability the Gate has never had: its CLI
     * backends run a turn synchronously, while Hermes accepts a run, returns an
     * id immediately, and streams events until it reaches a terminal state.
     */
    async startRun(prompt, { sessionId, model } = {}) {
      const payload = { input: prompt };
      if (sessionId) payload.session_id = sessionId;
      // Hermes' runs handler reads `provider` and `model` separately, exactly
      // as chat does. A qualified "provider/model" forwarded whole reached it
      // as a bare model with no provider, which it routed to a custom endpoint
      // that rejected the id (2026-09-16). Split it the way sendMessage does.
      if (model && typeof model === 'object') {
        if (model.modelId) payload.model = model.modelId;
        if (model.providerId) payload.provider = model.providerId;
      } else if (typeof model === 'string' && model) {
        const separator = model.indexOf('/');
        if (separator > 0) {
          payload.provider = model.slice(0, separator);
          payload.model = model.slice(separator + 1);
        } else {
          payload.model = model;
        }
      }
      return call('/v1/runs', { method: 'POST', body: JSON.stringify(payload) });
    },

    async getRunStatus(runId) {
      return call(`/v1/runs/${encodeURIComponent(runId)}`);
    },

    async stopRun(runId) {
      await call(`/v1/runs/${encodeURIComponent(runId)}/stop`, { method: 'POST', body: JSON.stringify({}) });
    },

    async steerRun(runId, text) {
      await call(`/v1/runs/${encodeURIComponent(runId)}/steer`, {
        method: 'POST',
        body: JSON.stringify({ input: text }),
      });
    },

    /** Raw SSE stream, relayed by the Gate rather than parsed here. */
    async runEvents(runId, { signal } = {}) {
      const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
      const response = await fetchImpl(`${root}/v1/runs/${encodeURIComponent(runId)}/events`, {
        headers,
        signal,
      });
      if (!response.ok) {
        const error = new Error(`hermes: run events HTTP ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return response;
    },

    // Only the identity the caller was given is sent; none is looked up, so a
    // request nobody saw cannot be approved. A Hermes that fences by execution
    // generation refuses any field beyond these three.
    async replyApproval(runId, { approved, choice, requestId, executionGeneration, feedback } = {}) {
      const picked = choice ?? (approved ? 'once' : 'deny');
      const identity = {
        ...(requestId !== undefined ? { request_id: requestId } : {}),
        ...(executionGeneration !== undefined ? { execution_generation: executionGeneration } : {}),
      };
      await call(`/v1/runs/${encodeURIComponent(runId)}/approval`, {
        method: 'POST',
        body: JSON.stringify(executionGeneration !== undefined
          ? { choice: picked, ...identity }
          : { approved, choice: picked, ...identity, ...(feedback ? { feedback } : {}) }),
      });
    },

    // Native Hermes approvals name a run AND, on the canonical gateway, a
    // particular control in that run's execution generation. Do not use the
    // generic chat reply shape or grant a session/permanent allowance.
    voiceApproval(event) {
      const { run_id: runId, request_id, prompt_id, execution_generation: generation } = event ?? {};
      if (typeof runId !== 'string' || !runId) return null;
      const requestId = request_id ?? prompt_id;
      const hasIdentity = requestId !== undefined || generation !== undefined;
      if (hasIdentity && (typeof requestId !== 'string' || !requestId
        || !Number.isSafeInteger(generation) || generation < 0)) return null;
      return {
        key: JSON.stringify([runId, requestId, generation]),
        tool: typeof event.command === 'string' ? 'terminal' : (event.tool ?? event.tool_name),
        summary: event.command || event.summary || event.description,
        reply: (approved) => call(`/v1/runs/${encodeURIComponent(runId)}/approval`, {
          method: 'POST',
          signal: AbortSignal.timeout(5000),
          body: JSON.stringify({
            ...(hasIdentity ? { request_id: requestId, execution_generation: generation } : {}),
            choice: approved ? 'once' : 'deny',
          }),
        }),
      };
    },

    /**
     * Streaming turns.
     *
     * The Gate's other backends are subscribe-then-send: `streamEvents` opens a
     * feed, `sendMessage` pushes the turn down it. Hermes has no such split --
     * one POST both sends and streams -- so this is modelled as what it is
     * rather than faked as a two-step handshake, and `streamEvents` stays a
     * no-op for the same reason `abort` throws: an empty subscription that
     * never yields is worse than an absent one.
     *
     * /v1/chat/completions is chosen over the session-native
     * /api/sessions/{id}/chat/stream because it emits OpenAI-shaped chunks --
     * exactly what the Gate already writes to its own clients -- so the turn
     * can be relayed instead of translated. The session binding comes from
     * X-Hermes-Session-Id, which is the same path the app's own Hermes client
     * takes, and the same session the non-streaming `sendMessage` writes to.
     *
     * Returns the raw Response: the caller owns the framing.
     */
    async sendMessageStreaming(sessionId, { text, model, effort, images, files, source } = {}, signal) {
      const resolved = await withProvider(model);
      const headers = {
        'Content-Type': 'application/json',
        'X-Hermes-Session-Id': sessionId,
        ...(source === 'voice' ? { 'X-Versutus-Turn-Source': 'voice' } : {}),
      };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      // An attachment is half the question. This endpoint speaks the OpenAI
      // content-parts shape (it is the one the app already sends, and the one
      // this route relays verbatim), so a captioned picture travels as a part
      // rather than being flattened into the caption — which had the model
      // answering a picture it was never shown. Text-only turns keep the plain
      // string every backend already handles.
      const content = images?.length || files?.length
        ? [...(text ? [{ type: 'text', text }] : []), ...(images ?? []), ...(files ?? [])]
        : text;

      const response = await fetchImpl(`${root}/v1/chat/completions`, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          model: resolved?.modelId ?? 'hermes-agent',
          ...(resolved?.providerId ? { provider: resolved.providerId } : {}),
          ...(typeof effort === 'string' && effort ? { model_options: { reasoning_effort: effort } } : {}),
          messages: [
            ...(source === 'voice' ? [] : [{ role: 'system', content: DRAWN_REPLY }]),
            { role: 'user', content },
          ],
          stream: true,
        }),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const error = new Error(`hermes: ${detail || `HTTP ${response.status}`}`);
        error.status = response.status;
        throw error;
      }
      return response;
    },

    async streamEvents() {},

    async listBots() {
      if (!profilesHome) return { object: 'list', data: [] };
      const records = await listHermesBots(profilesHome);
      // Named prefixes reject the default listen key (ADR 0005): flag profiles
      // that merely copied it so the roster can say why they will not route.
      const defaultKey = records.find((record) => record.id === 'default')?.listenKey ?? null;
      // ...and when the host has multiplex off, say THAT instead: /p/<name>/
      // is not an address at all there, so a distinct key alone changes
      // nothing. Unreadable config stays null and the key verdict stands.
      const multiplex = await hostMultiplexEnabled();
      return { object: 'list', data: records.map((record) => toPublicBot(record, defaultKey, multiplex)) };
    },

    /**
     * One Bot, with its soul. Deliberately separate from listBots: the roster
     * is re-read constantly and a soul can be long, so it is fetched only when
     * a Bot is actually opened. The listen key never crosses this boundary —
     * toPublicBot decides what is public, exactly as it does for the roster.
     */
    async getBot({ id } = {}) {
      const refuse = () => {
        const error = new Error(`unknown bot "${id}"`);
        error.code = 'unknown_bot';
        error.status = 404;
        return error;
      };
      if (!profilesHome || !id) throw refuse();
      const records = await listHermesBots(profilesHome);
      const record = records.find((entry) => entry.id === id);
      if (!record) throw refuse();
      const defaultKey = records.find((entry) => entry.id === 'default')?.listenKey ?? null;
      const multiplex = await hostMultiplexEnabled();
      const soul = await readHermesSoul(profilesHome, id);
      return { ...toPublicBot(record, defaultKey, multiplex), soul };
    },

    /**
     * One Bot's memory, read on demand like its soul. Only the whitelisted
     * `memories/` files are returned — never the directory, never a path the
     * client supplies. An unknown Bot is refused by name.
     */
    async getBotMemory({ id } = {}) {
      const refuse = () => {
        const error = new Error(`unknown bot "${id}"`);
        error.code = 'unknown_bot';
        error.status = 404;
        return error;
      };
      if (!profilesHome || !id) throw refuse();
      const records = await listHermesBots(profilesHome);
      if (!records.some((entry) => entry.id === id)) throw refuse();
      const memory = await readHermesMemory(profilesHome, id);
      return { id, files: memory?.files ?? [] };
    },

    /**
     * Write one memory file, after the phone's confirmation. The whitelist is
     * enforced in the profile reader; an unknown Bot is refused first.
     */
    async setBotMemory({ id, name, text } = {}) {
      const refuse = () => {
        const error = new Error(`unknown bot "${id}"`);
        error.code = 'unknown_bot';
        error.status = 404;
        return error;
      };
      if (!profilesHome || !id) throw refuse();
      const records = await listHermesBots(profilesHome);
      if (!records.some((entry) => entry.id === id)) throw refuse();
      await writeHermesMemory(profilesHome, id, name, text);
      return { id, name, bytes: typeof text === 'string' ? text.length : 0 };
    },

    async deliverGroupMessage({ name, memberIds, mentionedIds, text } = {}) {
      const { planGroupRounds, groupSessionTitle, groupTurnPrompt, runGroupTurns } =
        await import('../bot-groups.mjs');
      const steps = planGroupRounds({ memberIds: memberIds ?? [], mentionedIds: mentionedIds ?? [] });
      // A quiet bot is skipped; a wholly quiet ROUND ends the conversation.
      // Breaking on the first silence cut a three-bot room to one speaker,
      // because the bot after the quiet one was never asked. A throw or a hang
      // is that speaker's miss — the rest of the round still answers.
      return runGroupTurns({
        steps,
        ask: async (step, spoken) => {
          const scoped = await this.forBot(step.botId);
          const sessions = await scoped.listSessions();
          const title = groupSessionTitle(name);
          let session = sessions.find((entry) => entry.title === title);
          if (!session) session = await scoped.createSession({ title });
          // Each speaker hears the room, not just the original message. Handing
          // every bot the same prompt in isolation is what turned one message
          // into nine near-identical replies — there was nothing to build on and
          // no way for a round to end.
          const prompt = groupTurnPrompt({ text: text ?? '', replies: spoken, botId: step.botId });
          const result = await scoped.sendMessage(session.id, { text: prompt });
          return typeof result?.text === 'string' ? result.text : '';
        },
      });
    },

    async handoffMention({ fromId, toId, text } = {}) {
      if (!toId || !fromId) {
        const error = new Error('fromId and toId are required');
        error.code = 'invalid_handoff';
        error.status = 400;
        throw error;
      }
      const scoped = await this.forBot(toId);
      const sessions = await scoped.listSessions();
      let chat = sessions.find((session) => session.title === 'Bot Chat');
      if (!chat) chat = await scoped.createSession({ title: 'Bot Chat' });
      return scoped.sendMessage(chat.id, {
        text: `Message from 🤖 ${fromId} (@${fromId}):\n\n${text ?? ''}`,
      });
    },

    async forBot(botId) {
      if (!profilesHome) {
        const error = new Error('Hermes home is not configured');
        error.code = 'unknown_bot';
        error.status = 404;
        throw error;
      }
      const record = await getHermesBot(profilesHome, botId);
      if (!record) {
        const error = new Error(`unknown bot "${botId}"`);
        error.code = 'unknown_bot';
        error.status = 404;
        throw error;
      }
      if (!record.listenKey) {
        const error = new Error(`bot "${botId}" has no API_SERVER_KEY`);
        error.code = 'bot_not_routable';
        error.status = 409;
        throw error;
      }
      if (botId !== 'default') {
        // A named prefix refuses the default listen key (ADR 0005); refuse
        // here with the fix instead of letting the chat 401 speak for it.
        const defaultKey = (await getHermesBot(profilesHome, 'default'))?.listenKey ?? null;
        if (record.listenKey === defaultKey) {
          const multiplexOff = (await hostMultiplexEnabled()) === false;
          const error = new Error(
            multiplexOff
              ? `bot "${botId}" cannot be addressed: gateway.multiplex_profiles is off, so /p/${botId}/ serves the default profile — enable multiplex on the host, then give the profile its own API_SERVER_KEY`
              : `bot "${botId}" still uses the default listen key; /p/${botId}/ rejects it — give the profile its own API_SERVER_KEY`,
          );
          error.code = 'bot_not_routable';
          error.status = 409;
          throw error;
        }
      }
      return createHermesBackend({
        baseUrl: `${root}/p/${encodeURIComponent(botId)}`,
        apiKey: record.listenKey,
        fetchImpl,
        profilesHome,
        executablePath,
        botId,
        runCliImpl,
      });
    },

    async createBot({ name, soul, inheritKeys = false, description, modelId, providerId } = {}) {
      const id = validateBotId(name);
      if (!id) {
        const error = new Error('invalid bot name');
        error.code = 'invalid_bot_name';
        error.status = 400;
        throw error;
      }
      if (!profilesHome || !executablePath) {
        const error = new Error('Hermes executable or home is not configured');
        error.code = 'backend_unsupported';
        error.status = 501;
        throw error;
      }
      const deadline = Date.now() + createBudgetMs;
      const removal = { rmImpl, delaysMs: removeRetryDelaysMs };
      const runCreateCommand = async (args, limitMs, message) => {
        let result;
        let neverRan = false;
        try {
          const timeoutMs = Math.min(limitMs, Math.max(1, deadline - Date.now()));
          result = await runCliImpl(executablePath, args, { timeoutMs, killTree: true });
        } catch (cause) {
          // Transport errors, like CLI output, can contain inherited credentials.
          // A spawn failure carries a code; our own time limit does not.
          neverRan = Boolean(cause?.code);
        }
        if (result?.code === 0) return;
        const error = new Error(message);
        error.code = 'bot_create_failed';
        error.status = 502;
        // For the caller to judge by. The CLI's words are read here, never kept.
        error.notOurs = neverRan || result !== undefined;
        error.alreadyExists = /already exists/i.test(`${result?.stdout ?? ''}\n${result?.stderr ?? ''}`);
        throw error;
      };
      const args = createBotArgs({ name: id, inheritKeys, description });
      const botHome = join(profilesHome, 'profiles', id);
      const botExists = () => Object.assign(new Error(`bot "${id}" already exists`), { code: 'bot_exists', status: 409 });
      return oneAtATime(profilesHome, id, async () => {
        await clearRememberedLeftover(profilesHome, id, removal);
        if (await getHermesBot(profilesHome, id)) throw botExists();
        // Seen right before the create command: only then can a folder of this
        // name be this call's to remove.
        let ours = await nothingThere(profilesHome, id);
        // A refused .env replace leaves the CLI's original key as the only copy;
        // deleting the profile would destroy it (hermes-bot-lookup.test.mjs).
        // Every other failure removes what this call made, so the next create is
        // not refused with bot_exists.
        let envRefused = false;
        try {
          try {
            await runCreateCommand(args, 60_000, 'failed to create profile');
          } catch (error) {
            // A create that ran to its own exit, or never ran, proves nothing
            // about a folder found now: someone else may have made it. Only
            // one we cut off at its time limit is taken to be ours.
            if (error.notOurs) {
              if (ours && !(await nothingThere(profilesHome, id))) {
                error.message += '; its folder was left on the PC';
              }
              ours = false;
            }
            if (error.alreadyExists) throw botExists();
            throw error;
          }
          await mkdir(botHome, { recursive: true });
          const defaultKey = (await getHermesBot(profilesHome, 'default'))?.listenKey ?? null;
          let envText = '';
          try {
            envText = await readFile(join(botHome, '.env'), 'utf8');
          } catch {
            envText = '';
          }
          const ensured = ensureDistinctListenKey(envText, defaultKey);
          // Temp copy, then a rename onto the live .env. This file carries the key
          // just minted and every inherited provider key, and it is the only place
          // any of them exist: a truncating write that a kill interrupted left a
          // Bot with no API_SERVER_KEY and no way to restore one. The rename lands a
          // fresh temp file, so the mode is stated rather than inherited from
          // whatever Hermes created — same convention as the other secret files
          // (tokens.mjs, pairing.mjs, device-tokens.mjs).
          try {
            await writeFileAtomic(join(botHome, '.env'), ensured.envText, { encoding: 'utf8', mode: 0o600 });
          } catch (error) {
            envRefused = true;
            throw error;
          }
          if (typeof soul === 'string' && soul.trim()) {
            await writeFileAtomic(join(botHome, 'SOUL.md'), soul, { encoding: 'utf8' });
          }
          if (modelId) {
            await runCreateCommand(
              ['-p', id, 'config', 'set', 'model.default', String(modelId)],
              60_000,
              'failed to pin model',
            );
          }
          if (providerId) {
            await runCreateCommand(
              ['-p', id, 'config', 'set', 'model.provider', String(providerId)],
              60_000,
              'failed to pin provider',
            );
          }
          const record = await getHermesBot(profilesHome, id);
          return toPublicBot(
            record ?? { id, displayName: id, listenKey: ensured.listenKey, home: botHome },
            defaultKey,
          );
        } catch (error) {
          // The same fixed error goes on: CLI output never reaches the client.
          if (ours && !envRefused) await removeLeftover(profilesHome, id, removal);
          throw error;
        }
      });
    },

    /**
     * Edit an existing Bot (ADR 0015 write path). Same bounded ownership as
     * createBot: SOUL.md and the one-line profile.yaml description are file
     * writes inside the bot's home; the model pin is the fixed
     * `hermes -p <id> config set` argv. Fields left absent are untouched;
     * only what the request carries is applied. Null model fields explicitly
     * remove that pin so Hermes falls back to its profile default.
     */
    async updateBot({ id, soul, description, modelId, providerId } = {}) {
      const botId = validateBotId(id);
      if (!botId) {
        // validateBotId also rejects "default": the default profile is not a
        // bot (ADR 0011) and must never be edited through this surface.
        const error = new Error('invalid bot name');
        error.code = 'invalid_bot_name';
        error.status = 400;
        throw error;
      }
      if (!profilesHome || !executablePath) {
        const error = new Error('Hermes executable or home is not configured');
        error.code = 'backend_unsupported';
        error.status = 501;
        throw error;
      }
      const existing = await getHermesBot(profilesHome, botId);
      if (!existing) {
        const error = new Error(`unknown bot "${botId}"`);
        error.code = 'unknown_bot';
        error.status = 404;
        throw error;
      }
      const botHome = join(profilesHome, 'profiles', botId);

      const editedPaths = [
        typeof description === 'string' ? join(botHome, 'profile.yaml') : null,
        typeof soul === 'string' ? join(botHome, 'SOUL.md') : null,
        modelId === null || providerId === null
          || (typeof modelId === 'string' && modelId.trim())
          || (typeof providerId === 'string' && providerId.trim())
          // config.yaml also carries the provider API keys, so its rollback
          // re-create states the same 0600 as the edit write below rather
          // than the process default a fresh temp file would get.
          ? { path: join(botHome, 'config.yaml'), mode: 0o600 } : null,
      ].filter(Boolean);
      return withBotEditRollback(botHome, editedPaths, async () => {
        if (typeof description === 'string') {
          const profilePath = join(botHome, 'profile.yaml');
          let yamlText = '';
          try {
            yamlText = await readFile(profilePath, 'utf8');
          } catch {
            yamlText = '';
          }
          const next = upsertProfileDescription(yamlText, description);
          if (next !== yamlText) {
            await writeFileAtomic(profilePath, next, { encoding: 'utf8' });
          }
        }

        if (typeof soul === 'string') {
          await mkdir(botHome, { recursive: true });
          await writeFileAtomic(join(botHome, 'SOUL.md'), soul, { encoding: 'utf8' });
        }

        const clearFields = [
          modelId === null ? 'default' : null,
          providerId === null ? 'provider' : null,
        ].filter(Boolean);
        if (clearFields.length > 0) {
          const configPath = join(botHome, 'config.yaml');
          const configText = await readFile(configPath, 'utf8').catch(() => '');
          const nextConfig = removeModelPins(configText, clearFields);
          if (nextConfig !== configText) {
            // config.yaml also carries the provider API keys Hermes put there,
            // so it gets the same stated 0600 as .env rather than whatever mode
            // the file it replaces happened to have.
            await writeFileAtomic(configPath, nextConfig, { encoding: 'utf8', mode: 0o600 });
          }
        }

        if (typeof modelId === 'string' && modelId.trim()) {
          const pin = await runCliImpl(
            executablePath,
            ['-p', botId, 'config', 'set', 'model.default', modelId.trim()],
            { timeoutMs: 15_000 },
          );
          if (pin?.code !== 0) {
            // CLI output can contain inherited credentials, so the
            // client-facing error stays a fixed message (createBot's
            // runCreateCommand discards output for the same reason).
            const error = new Error('failed to pin model');
            error.code = 'bot_update_failed';
            error.status = 502;
            throw error;
          }
        }
        if (typeof providerId === 'string' && providerId.trim()) {
          const pin = await runCliImpl(
            executablePath,
            ['-p', botId, 'config', 'set', 'model.provider', providerId.trim()],
            { timeoutMs: 15_000 },
          );
          if (pin?.code !== 0) {
            const error = new Error('failed to pin provider');
            error.code = 'bot_update_failed';
            error.status = 502;
            throw error;
          }
        }

        const record = await getHermesBot(profilesHome, botId);
        // updateBot never touches keys, but the response should agree with the
        // roster: a copied default listen key is reported, not promised.
        const defaultKey = (await getHermesBot(profilesHome, 'default'))?.listenKey ?? null;
        return toPublicBot(record ?? existing, defaultKey);
      });
    },
  };
  return api;
}
