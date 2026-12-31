import { createNativeServer } from './native-server.mjs';
import { createStdioServer } from './stdio-server.mjs';
import { answerAcpServerRequest } from './acp-permissions.mjs';
import { codexChange } from './change-kind.mjs';
import { isApprovalRequest } from './backends/codex.mjs';
import { createPermissionBridge } from './claude-permissions.mjs';
import { createOpenCodePermissionBridge } from './opencode-permissions.mjs';
import { createOpenCodeQuestionBridge } from './opencode-questions.mjs';

// How long a backend whose server will not start stays unretried. The first
// cold read after a Gate restart otherwise pays the supervisor's whole start
// timeout again on every follow-up request, for a server that is simply absent.
const BACKOFF_STEPS_MS = [5_000, 15_000, 60_000, 300_000];

/** Codex announces an edit's files on the item, not on its request to make it. */
function noteFileEdit(edits, { method, params } = {}) {
  const item = params?.item;
  if (item?.type !== 'fileChange') return;
  if (method === 'item/completed') edits.delete(item.id);
  if (method !== 'item/started') return;
  edits.set(item.id, (Array.isArray(item.changes) ? item.changes : [])
    .flatMap((change) => [change?.path, change?.kind?.move_path ?? change?.kind?.movePath])
    .filter((path) => typeof path === 'string' && path));
}

/** Windows runs every Codex command through its PowerShell, which says nothing. */
const POWERSHELL_WRAPPER = /^(?:"[A-Za-z]:\\+Windows\\+System32\\+WindowsPowerShell\\+v1\.0\\+powershell\.exe"|powershell(?:\.exe)?|pwsh(?:\.exe)?)\s+-Command\s+([\s\S]+)$/i;

/** What the phone's card and the chat's ruling line say a Codex request is. */
// The phone approves from these words, so a command is shown whole. One too long
// for a card is cut, and says so.
const SHOWN_MAX = 4000;
const CUT = ' … (cut: too long to show)';

function codexSummary(method, params, change) {
  const oneLine = (text) => text.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
  const command = Array.isArray(params.command) ? params.command.join(' ') : params.command;
  if (typeof command === 'string' && command) {
    const inner = POWERSHELL_WRAPPER.exec(command)?.[1]?.trim();
    const said = !inner ? command
      : /^'[\s\S]*'$/.test(inner) ? inner.slice(1, -1).replaceAll("''", "'") : inner;
    const whole = oneLine(said);
    return whole.length > SHOWN_MAX ? whole.slice(0, SHOWN_MAX - CUT.length) + CUT : whole;
  }
  const files = change.kind === 'edit' ? change.paths : [];
  if (files.length) {
    const said = oneLine(files.length > 1 ? `${files[0]} and ${files.length - 1} more` : files[0]);
    // A long path keeps its end, where the file's name is.
    return said.length > 160 ? `…${said.slice(-159)}` : said;
  }
  return oneLine(typeof params.reason === 'string' && params.reason ? params.reason : method).slice(0, 160);
}

/**
 * Resolves an environment id to a live backend — the native server that owns
 * that platform's sessions, models and tools.
 *
 * One supervisor per environment, cached: a second native server against the
 * same data directory corrupts it, so this is the single place allowed to bring
 * one up.
 */
export function createBackendManager({
  store,
  registry,
  vault,
  // Live per-environment status, shared with CliEnvironmentService. Adapter
  // capabilities are a static declaration; this is what says whether the CLI
  // behind them answered.
  environmentState,
  approvals,
  questions,
  // Persistent pending-copy store, passed to Claude Code's per-turn backend.
  copies,
  // Each chat's Ask, Auto or Planning (chat-modes.mjs). Claude Code plans in
  // its own plan mode on a Planning chat.
  chatModes,
  // Chats deleted on the phone that an ACP tool still lists (removed-chats.mjs).
  removedChats,
  approvalTimeoutMs = 120_000,
  buildEnvironment,
  onDiagnostic,
  // Where a credential binding that did not resolve is reported. It used to be
  // swallowed: on a Mac with no working vault the Hermes API_SERVER_KEY was
  // silently left out, Hermes attached anyway, and every call not tied to a bot
  // answered 401 with nothing in any log saying why.
  onCredentialIssue = (message) => console.warn(`[gate] ${message}`),
  // Left undefined so the transport picks the supervisor; an injected factory
  // (tests) overrides both.
  createServer,
  // Injectable so a suite can walk the backoff windows without waiting them out.
  now = Date.now,
} = {}) {
  const servers = new Map();
  const backends = new Map();
  // What Planning changed in a tool's own settings, kept with the chat's mode.
  const planMemoryOf = (environmentId) => ({
    get: (sessionId) => chatModes.held(environmentId, sessionId),
    set: (sessionId, value) => chatModes.hold(environmentId, sessionId, value),
  });
  // A stdio server multiplexes every thread over one connection, so listeners
  // register here and filter by their own session.
  const listeners = new Map();
  const methodSets = new Map();
  // Environments whose server failed to start, with the window before the next
  // attempt. Cleared by the first success.
  const unavailable = new Map();
  // The start attempt in flight per environment, so concurrent callers share
  // one and one failed start is one step of the ladder rather than one per
  // caller.
  const starting = new Map();
  const explicitStarts = new Map();
  // The credentials resolved for the environment whose server is cached above,
  // remembered for exactly that server's lifetime (cleared in stopAll): a
  // lookup of a running environment must not decrypt the vault again, but a
  // respawn that rebuilds the backend must not lose its credentials either.
  const credentialsByEnvironment = new Map();
  // One cold create in flight per environment. Concurrent lookups share that
  // vault read and the server it publishes. Cleared in stopAll with the rest.
  const opening = new Map();
  // Claude Code answers a permission prompt through an MCP tool that posts to a
  // loopback bridge, so an environment that has an inbox behind it gets exactly
  // one. Both the bridge and the promise that creates it are cached: two turns
  // opening at once must not start two listeners, or one turn would carry a URL
  // the inbox never answers.
  const permissionBridges = new Map();
  const permissionBridgeOpening = new Map();
  const questionBridges = new Map();
  const codexVoiceTurns = new Map();

  return {
    get, list, describe, methodsOf, stopAll, isBackendCapable, subscribe, liveStdioRpc, credentialsOf,
    isAnswering, isStarting, getIfAnswering, start,
  };

  /**
   * The JSON-RPC connection of a stdio backend that is already running.
   * Looking does not start one. A usage read reuses it and does not close it.
   */
  function liveStdioRpc(environmentId) {
    const handle = servers.get(environmentId)?.current?.();
    return handle?.rpc ?? null;
  }

  /**
   * Credentials bound to an environment, for a reader that must call the
   * company that issued them. The values are not logged.
   */
  async function credentialsOf(environmentId) {
    if (credentialsByEnvironment.has(environmentId)) {
      return credentialsByEnvironment.get(environmentId) ?? {};
    }
    const record = await store.get(environmentId).catch(() => null);
    if (!record) return {};
    return resolveCredentials(record);
  }

  /** Receive raw notifications for an environment; returns an unsubscribe. */
  function subscribe(environmentId, handler) {
    const set = listeners.get(environmentId) ?? new Set();
    set.add(handler);
    listeners.set(environmentId, set);
    return () => set.delete(handler);
  }

  function fanOut(environmentId, message) {
    for (const handler of listeners.get(environmentId) ?? []) {
      try {
        handler(message);
      } catch {
        // one bad listener must not stop the others
      }
    }
  }

  function isBackendCapable(record) {
    if (!record?.enabled) return false;
    try {
      const adapter = registry.get(record.adapterId);
      return typeof adapter.createBackend === 'function' && Boolean(adapter.server);
    } catch {
      return false;
    }
  }

  /** Environments that can act as a chat backend, without starting anything. */
  async function list() {
    const records = await store.list();
    return records.filter(isBackendCapable);
  }

  /**
   * The method names this environment's backend exposes, learned without
   * starting anything.
   *
   * Every adapter's `createBackend` returns a plain object of closures, so
   * building one over inert stubs costs nothing and spawns no CLI — which is
   * what lets a caller that only wants `listBots` skip the Codex app-server it
   * would otherwise cold-start to learn the answer. `null` means unknown (no
   * record, no factory, or the factory threw), and callers fall back to starting
   * the environment.
   */
  async function methodsOf(environmentId) {
    if (methodSets.has(environmentId)) return methodSets.get(environmentId);
    const record = await store.get(environmentId).catch(() => null);
    if (!record) return null;
    let adapter;
    try {
      adapter = registry.get(record.adapterId);
    } catch {
      return null;
    }
    const methods = probeMethods(adapter, record);
    // A null is deliberately not cached: "unknown" must not become permanent, or
    // one failed probe would cost this optimisation for the rest of the process.
    if (methods) methodSets.set(environmentId, methods);
    return methods;
  }

  function probeMethods(adapter, record) {
    if (typeof adapter?.createBackend !== 'function') return null;
    try {
      const backend = adapter.createBackend(inertOptions(adapter, record));
      if (!backend || typeof backend !== 'object') return null;
      return new Set(Object.keys(backend).filter((name) => typeof backend[name] === 'function'));
    } catch {
      return null;
    }
  }

  /**
   * Wire-safe description for the app's backend picker and the authenticated
   * `/v1/backends`. `workspaceRoot` stays here because an operator editing an
   * environment needs it; the public manifest strips it in `buildManifest`,
   * since `/.well-known/gateway.json` is answered without a device grant.
   */
  async function describe() {
    return (await list()).map((record) => {
      const adapter = registry.get(record.adapterId);
      const status = environmentState?.get?.(record.id) ?? {};
      return {
        id: record.id,
        label: record.label,
        kind: 'environment',
        adapterId: record.adapterId,
        capabilities: adapter.capabilities ?? [],
        workspaceRoot: record.workspacePolicy?.defaultRoot,
        state: status.state ?? (record.enabled ? 'stopped' : 'disabled'),
        ...(status.probe?.cliVersion ? { cliVersion: status.probe.cliVersion } : {}),
      };
    });
  }

  async function isAnswering(id) {
    const record = await store.get(id).catch(() => null);
    if (!isBackendCapable(record)) return false;
    const adapter = registry.get(record.adapterId);
    const server = servers.get(id);
    if (server) return Boolean(await (server.reachable?.() ?? server.current?.()));
    if ((adapter.server.transport ?? 'http') !== 'http') return false;
    const probe = (createServer ?? createNativeServer)({ record, adapter });
    return Boolean(await probe.reachable?.());
  }

  function isStarting(id) {
    return explicitStarts.has(id) || starting.has(id) || opening.has(id);
  }

  async function getIfAnswering(id) {
    if (!await isAnswering(id)) return null;
    return get(id, { onlyIfAnswering: true });
  }

  function start(id) {
    if (explicitStarts.has(id)) return explicitStarts.get(id);
    unavailable.delete(id);
    const attempt = get(id).then(() => undefined).finally(() => {
      if (explicitStarts.get(id) === attempt) explicitStarts.delete(id);
    });
    explicitStarts.set(id, attempt);
    return attempt;
  }

  /** Ensure the environment's server is up and return a backend bound to it. */
  async function get(environmentId, { onlyIfAnswering = false } = {}) {
    const record = await store.get(environmentId);
    if (!record) throw new Error(`environment "${environmentId}" not found`);
    if (!isBackendCapable(record)) {
      throw new Error(`environment "${environmentId}" cannot act as a chat backend`);
    }
    const adapter = registry.get(record.adapterId);

    // A per-turn CLI owns its processes inside the adapter. There is no HTTP
    // or JSON-RPC supervisor to construct here.
    if (adapter.server?.transport === 'per-turn') {
      const cached = backends.get(environmentId);
      if (cached) return cached.backend;
      // A per-turn CLI's approval prompt is the CLI's own unless there is an
      // inbox for it to reach. Claude Code is the one whose prompt can be
      // bridged; every other adapter is built exactly as before.
      const permissionBridge = record.adapterId === 'claude-code' && approvals
        ? await openPermissionBridge(environmentId)
        : undefined;
      const backend = adapter.createBackend({
        record,
        ...(permissionBridge ? { permissionBridge } : {}),
        ...(copies ? { copies } : {}),
        ...(chatModes ? { planningOf: (sessionId) => chatModes.peek(environmentId, sessionId).mode === 'planning' } : {}),
      });
      backends.set(environmentId, { key: 'per-turn', backend });
      return backend;
    }

    const isStdio = adapter.server?.transport === 'stdio';
    let server = servers.get(environmentId);
    // Resolved once here rather than only inside the factory: an HTTP backend
    // attached to an operator's own server may still need to authenticate to
    // it (Hermes requires a bearer token on every route), and that is the
    // backend's concern, not the supervisor's.
    //
    // But only while creating the server. Once one is cached for the
    // environment, resolving again would decrypt the vault on every lookup and
    // re-report an unresolved binding each time it was asked for; the set
    // resolved at create time serves the whole life of that server.
    //
    // Concurrent cold lookups all pass the first map check. They share one
    // vault read and one server; a second decrypt here is the bug this cache
    // exists to stop, not an acceptable race.
    let credentials = server
      ? (credentialsByEnvironment.get(environmentId) ?? {})
      : null;
    if (!server) {
      let pending = opening.get(environmentId);
      if (!pending) {
        const work = resolveCredentials(record);
        let shared;
        shared = work.finally(() => {
          if (opening.get(environmentId) === shared) opening.delete(environmentId);
        });
        opening.set(environmentId, shared);
        pending = shared;
      }
      const resolved = await pending;
      server = servers.get(environmentId);
      credentials = server
        ? (credentialsByEnvironment.get(environmentId) ?? resolved ?? {})
        : resolved;
    }
    if (!server) {
      credentialsByEnvironment.set(environmentId, credentials);
      // HTTP servers can be shared with an operator's own instance; a stdio
      // server is bound to its pipe and is always ours.
      const factory = createServer ?? (isStdio ? createStdioServer : createNativeServer);
      // The files each Codex edit touches, from its item, until it ends.
      const fileEdits = new Map();
      server = factory({
        record,
        adapter,
        vault,
        credentials,
        buildEnvironment,
        onDiagnostic,
        ...(isStdio ? {
          onNotification: (message) => {
            noteFileEdit(fileEdits, message);
            fanOut(environmentId, message);
          },
          onServerRequest: async ({ method, params = {} } = {}) => {
            // An ACP agent asks in its own protocol's words (ADR 0017).
            if (record.adapterId === 'acp') {
              const outcome = await answerAcpServerRequest({ method, params }, {
                approvals,
                environmentId: record.id,
                timeoutMs: approvalTimeoutMs,
                announce: (payload) => fanOut(environmentId, { method: 'versutus/approval', params: payload }),
              });
              const chosen = (Array.isArray(params.options) ? params.options : [])
                .find((option) => option?.optionId === outcome?.outcome?.optionId);
              backends.get(environmentId)?.backend?.observePermission?.(params, chosen?.kind);
              return outcome;
            }
            const threadId = typeof params.threadId === 'string' ? params.threadId : null;
            const voice = threadId && codexVoiceTurns.get(environmentId)?.get(threadId);
            const accepts = !Array.isArray(params.availableDecisions)
              || params.availableDecisions.includes('accept');
            if (voice && isApprovalRequest(method)) {
              const allowed = await approvals.authorize({
                tool: method, backendId: environmentId, botId: voice.botId, sessionId: voice.sessionId,
                deviceId: voice.deviceId, signal: voice.signal, timeoutMs: voice.timeoutMs, requireDecision: true,
                announce: (payload) => fanOut(environmentId, {
                  method: 'versutus/approval', params: { ...payload, threadId },
                }),
              }).catch(() => false);
              if (method === 'item/permissions/requestApproval' || method === 'permissionsRequestApproval') {
                return { permissions: allowed ? (params.permissions ?? {}) : {}, scope: 'turn' };
              }
              if (method === 'execCommandApproval' || method === 'applyPatchApproval') {
                return { decision: allowed ? 'approved' : 'denied' };
              }
              return { decision: allowed && accepts ? 'accept' : 'decline' };
            }
            // An empty result grants the request. Only a method that is not an
            // approval may take it; an approval stays unanswered until a ruling.
            if (!isApprovalRequest(method)) return {};
            if (!approvals) throw new Error('codex: no approval handler is connected');

            const change = codexChange(method, params, fileEdits.get(params.itemId));
            const summary = codexSummary(method, params, change);
            const normalized = await approvals.normalize({
              type: 'workspace_write',
              runId: threadId,
              environmentId: record.id,
              operation: method,
              summary,
              change,
            });

            let ruling = normalized;
            if (normalized?.decision !== 'approve' && normalized?.decision !== 'deny') {
              const announce = (state) => {
                if (!threadId || !normalized?.approvalId) return;
                fanOut(environmentId, { method: 'versutus/approval', params: {
                  threadId, approvalId: normalized.approvalId, summary, state,
                } });
              };
              announce('pending');
              const waiting = approvals.waitForDecision(normalized?.approvalId);
              let timer;
              let expired = false;
              const timeout = new Promise((resolve, reject) => {
                timer = setTimeout(() => {
                  expired = true;
                  Promise.resolve(approvals.decide(normalized?.approvalId, 'deny', { outcome: 'expired' })).then(resolve, reject);
                }, approvalTimeoutMs);
                timer.unref?.();
              });
              try {
                ruling = await Promise.race([waiting, timeout]);
              } finally {
                clearTimeout(timer);
              }
              announce(expired ? 'expired' : ruling?.decision === 'approve' ? 'approved' : 'denied');
            }

            return { decision: ruling?.decision === 'approve' && accepts ? 'accept' : 'decline' };
          },
        } : {}),
      });
      servers.set(environmentId, server);
    }

    // A refusal remembered from a start that failed is not the last word: the
    // operator may have brought the server up while the Gate was waiting it out
    // (`opencode serve`'s first start after a reboot takes well over 30 s on
    // this host, longer than the supervisor's own start bound), and re-throwing
    // the first error until the window ends reported "did not become reachable"
    // for minutes against a server that was running. So the window asks the
    // supervisor what it can see without starting anything, and only a still
    // empty answer keeps the refusal.
    const remembered = unavailable.get(environmentId);
    if (remembered && now() < remembered.retryAt) {
      if (!(await server.reachable?.())) throw remembered.error;
      unavailable.delete(environmentId);
    }
    // One attempt per environment, however many callers ask for it. The
    // supervisor already shares the spawn, so every concurrent caller used to
    // await the *same* failed start and still advance the backoff on its own —
    // four concurrent reads of a cold environment landed it in the five-minute
    // step after a single failure.
    let attempt = starting.get(environmentId);
    if (onlyIfAnswering) {
      // A health answer can disappear between the look and the list.
      if (isStdio) attempt = server.current?.();
      else if (server.attachIfReachable) attempt = server.attachIfReachable();
      else if (await server.reachable?.()) attempt = server.ensureRunning();
      else return null;
    } else if (!attempt) {
      const pending = server.ensureRunning().then(
        (handle) => handle,
        (error) => {
          markUnavailable(environmentId, error);
          throw error;
        },
      );
      let shared;
      // Released on settle, and only while this attempt is still the current
      // one: a stopAll() during the attempt has already replaced it.
      shared = pending.finally(() => {
        if (starting.get(environmentId) === shared) starting.delete(environmentId);
      });
      starting.set(environmentId, shared);
      attempt = shared;
    }
    const handle = await attempt;
    if (!handle) return null;
    unavailable.delete(environmentId);
    // A stdio backend is bound to one pipe, so a respawn must rebind rather than
    // hand back the backend wrapped around the dead child's rpc.
    const key = handle.baseUrl ?? `stdio:${handle.generation ?? 0}`;
    const cached = backends.get(environmentId);
    if (cached?.key === key) return cached.backend;

    // A native server may recover an ephemeral runtime credential from its
    // startup output. Hand that in-memory value to the adapter only when
    // building its backend; it is not part of the public server handle or the
    // vault-backed credentials cache.
    const backendCredentials = server.credentialsForBackend?.() ?? credentials;

    const opencodePermissionBridge = record.adapterId === 'opencode' && approvals
      ? createOpenCodePermissionBridge({
          approvals,
          backendId: record.id,
          environmentId: record.id,
          timeoutMs: approvalTimeoutMs,
        })
      : undefined;
    const opencodeQuestionBridge = record.adapterId === 'opencode' && questions
      ? openQuestionBridge(record.id)
      : undefined;
    const backend = isStdio
      ? adapter.createBackend({
          rpc: handle.rpc,
          cwd: record.workspacePolicy?.defaultRoot,
          // An ACP backend names its Bot after the record and reads the
          // agent's capabilities from its handshake; Codex ignores both.
          record,
          agentInfo: handle.handshakeResult ?? null,
          // One connection multiplexes every thread, so the backend needs the
          // raw stream to await its own turn.
          subscribe: (handler) => subscribe(environmentId, handler),
          ...(record.adapterId === 'acp' && chatModes
            ? { modeOf: (sessionId) => chatModes.peek(environmentId, sessionId).mode } : {}),
          ...(record.adapterId === 'acp' && removedChats ? {
            removed: {
              has: (sessionId) => removedChats.has(environmentId, sessionId),
              add: (sessionId) => removedChats.add(environmentId, sessionId),
            },
          } : {}),
          ...(record.adapterId === 'codex' && chatModes
            ? { planningOf: (threadId) => chatModes.peek(environmentId, threadId).mode === 'planning', planMemory: planMemoryOf(environmentId) } : {}),
          ...(record.adapterId === 'codex' && approvals?.authorize ? {
             registerVoiceThread(threadId, context) {
               const turns = codexVoiceTurns.get(environmentId) ?? new Map();
               const controller = new AbortController();
               const voice = {
                 ...context,
                 signal: context.signal ? AbortSignal.any([context.signal, controller.signal]) : controller.signal,
               };
               turns.set(threadId, voice);
               codexVoiceTurns.set(environmentId, turns);
               return () => {
                 if (turns.get(threadId) === voice) turns.delete(threadId);
                 if (!turns.size && codexVoiceTurns.get(environmentId) === turns) codexVoiceTurns.delete(environmentId);
                 controller.abort();
               };
            },
          } : {}),
          onApproval: async (runId, { approved } = {}) => {
            if (!approvals) throw new Error('codex: no approval handler is connected');
            const pending = approvals.list().filter((entry) => entry.environmentId === environmentId);
            // A different run id must not settle this command. The inbox decides
            // by approval id; this path only answers the thread it names.
            const entry = pending.find((candidate) => candidate.runId && candidate.runId === runId);
            const noPendingApproval = () => new Error(`codex: no pending approval for run ${runId ?? 'null'}`);
            if (!entry) throw noPendingApproval();
            const result = await approvals.decide(entry.approvalId, approved ? 'approve' : 'deny');
            if (result?.reason === 'unknown approval') throw noPendingApproval();
          },
        })
      : adapter.createBackend({
          baseUrl: handle.baseUrl,
          credentials: backendCredentials,
          record,
          ...(opencodePermissionBridge ? { permissionBridge: opencodePermissionBridge } : {}),
          ...(opencodeQuestionBridge ? { questionBridge: opencodeQuestionBridge } : {}),
          ...(record.adapterId === 'opencode' && chatModes
            ? { planningOf: (sessionId) => chatModes.peek(environmentId, sessionId).mode === 'planning', planMemory: planMemoryOf(environmentId) } : {}),
        });
    if (backend.modeChoices && chatModes) chatModes.limit(environmentId, backend.modeChoices);
    backends.set(environmentId, { key, backend });
    return backend;
  }

  /**
   * The bridge an environment's turns post their permission prompts to.
   *
   * Cached twice for the same reason a server is cached once: concurrent cold
   * calls all miss the map, and without the in-flight promise they would each
   * bind a listener, so a turn could be handed a URL nobody answers. A failure
   * is not cached — the next turn is allowed to retry rather than inherit a
   * broken port for the life of the process.
   */
  function openPermissionBridge(environmentId) {
    const settled = permissionBridges.get(environmentId);
    if (settled) return Promise.resolve(settled);
    const openingBridge = permissionBridgeOpening.get(environmentId);
    if (openingBridge) return openingBridge;
    const pending = createPermissionBridge({
      approvals,
      environmentId,
      timeoutMs: approvalTimeoutMs,
    }).then((bridge) => {
      permissionBridges.set(environmentId, bridge);
      return bridge;
    }).finally(() => {
      // Only this attempt is in flight while it settles, so the entry is its
      // own: a failed create clears the way for the next turn to try again.
      permissionBridgeOpening.delete(environmentId);
    });
    permissionBridgeOpening.set(environmentId, pending);
    return pending;
  }

  /** One OpenCode question bridge per environment, closed with the rest. */
  function openQuestionBridge(environmentId) {
    const existing = questionBridges.get(environmentId);
    if (existing) return existing;
    const bridge = createOpenCodeQuestionBridge({
      questions,
      backendId: environmentId,
      environmentId,
    });
    questionBridges.set(environmentId, bridge);
    return bridge;
  }

  /**
   * Remember a server that would not start, with the window before the next
   * attempt. The supervisor's own start timeout (30s for an HTTP server) is paid
   * once per window instead of once per request, and the refusal the caller sees
   * is the real one, unchanged. Counted per failed *start*, which is why the
   * marking lives on the shared attempt rather than on each awaiting caller.
   */
  function markUnavailable(environmentId, error) {
    const attempts = (unavailable.get(environmentId)?.attempts ?? 0) + 1;
    const step = BACKOFF_STEPS_MS[Math.min(attempts - 1, BACKOFF_STEPS_MS.length - 1)];
    unavailable.set(environmentId, { error, attempts, retryAt: now() + step });
  }

  /**
   * Credentials the operator deliberately bound to this environment. Only these
   * are injected; nothing is inherited from the Gate's own environment.
   */
  async function resolveCredentials(record) {
    const credentials = {};
    for (const [envName, ref] of Object.entries(record.credentialBindings ?? {})) {
      if (!vault) break;
      let value;
      let cause = 'no value stored for that reference';
      try {
        value = await vault.get(ref);
      } catch (error) {
        cause = `vault read failed (${error?.code ?? 'error'}: ${error?.message ?? error})`;
      }
      if (typeof value === 'string' && value) {
        credentials[envName] = value;
        continue;
      }
      // Still not fatal (an optional binding must not take a backend down), but
      // never silent: name the variable and reference, never a value.
      const message = `environment "${record.id}": credential binding ${envName} -> "${ref}" did not resolve: ${cause}`;
      try {
        onCredentialIssue(message, { environmentId: record.id, envName, ref });
      } catch {
        // a reporting hook must not break credential resolution
      }
      onDiagnostic?.({ environmentId: record.id, message });
    }
    return credentials;
  }

  async function stopAll() {
    for (const server of servers.values()) await Promise.resolve(server.stop?.()).catch(() => undefined);
    servers.clear();
    // A bridge still being opened belongs to an environment this stop has just
    // forgotten; await it first, so its listener is closed rather than leaked
    // and the cache below is not repopulated behind the clear.
    await Promise.all([...permissionBridgeOpening.values()].map((pending) => pending.catch(() => null)));
    for (const bridge of permissionBridges.values()) await bridge.close().catch(() => undefined);
    permissionBridges.clear();
    permissionBridgeOpening.clear();
    for (const bridge of questionBridges.values()) await Promise.resolve(bridge.close?.()).catch(() => undefined);
    questionBridges.clear();
    backends.clear();
    credentialsByEnvironment.clear();
    opening.clear();
    methodSets.clear();
    unavailable.clear();
    // An attempt still in flight belongs to a server that no longer exists; a
    // caller must not be handed its handle.
    starting.clear();
    explicitStarts.clear();
  }
}

/** Inert transports for a capability probe: nothing here can reach a process. */
function inertOptions(adapter, record) {
  const transport = adapter.server?.transport;
  if (transport === 'per-turn') return { record };
  if (transport === 'stdio') {
    return {
      rpc: refusingRpc(),
      cwd: record.workspacePolicy?.defaultRoot,
      subscribe: () => () => {},
    };
  }
  return { baseUrl: 'http://127.0.0.1:0', credentials: {}, record };
}

/** An rpc whose every call refuses, in case a factory touches it while building. */
function refusingRpc() {
  return new Proxy({}, {
    get(_target, property) {
      if (typeof property === 'symbol') return undefined;
      return () => Promise.reject(new Error('backend capability probe: no app-server'));
    },
  });
}
