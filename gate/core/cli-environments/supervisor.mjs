import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';

import { assertWorkspaceAccess } from './workspace-policy.mjs';
import { ApprovalService } from './approvals.mjs';
import { createWindowsJob } from './windows-job.mjs';
import { createEventLog } from './run-protocol.mjs';
import { createRunArchive, runStartedAtMs } from './run-archive.mjs';
import { buildCliEnvironment } from './process-environment.mjs';
import { spawnCommand } from './adapters/shared.mjs';

/**
 * Upper bound on one run.output event's text, in characters. The cap bounds
 * frame size, not data: output past it is sliced into further events rather
 * than dropped (the terminal module made that mistake once already), and a
 * streaming decoder carries a multi-byte sequence that straddles two 'data'
 * events so the split point never becomes U+FFFD.
 */
const MAX_OUTPUT_CHARS = 16_000;

/**
 * How many finished runs stay answerable in memory per environment. The disk
 * archive is the durable copy — it keeps its own wider tail and every event of
 * every run — so what this bounds is only the heap a long-lived Gate would
 * otherwise grow forever: the event log, the workspace and, until the verdict,
 * the child environment holding the operator's decrypted provider keys.
 */
const DEFAULT_MAX_RETAINED_RUNS = 100;

/**
 * Which run is newer, for the retention and listing orders. `startedAtMs` is
 * millisecond-resolution, so a burst of runs shares it and a bare time compare
 * leaves the order to insertion; the monotonic start counter is what makes
 * "newest first" mean the same thing on every call. Run ids break a full tie so
 * hydrated history (which has no counter of its own) still orders stably.
 */
function newestFirst(a, b) {
  if (a.startedAtMs !== b.startedAtMs) return b.startedAtMs - a.startedAtMs;
  const byStart = (b.startSeq ?? 0) - (a.startSeq ?? 0);
  if (byStart !== 0) return byStart;
  return a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0;
}

function oldestFirst(a, b) {
  return -newestFirst(a, b);
}

/**
 * The chat endpoint a run gets when the Gate's own port is known. That port
 * is the only one that can work, and a portless `http://127.0.0.1/...` resolves
 * to port 80 — a URL that is silently wrong rather than absent, so a CLI
 * following it fails somewhere else entirely. Returns null for anything that is
 * not a usable port.
 */
export function chatEndpointForPort(value) {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { chat: `http://127.0.0.1:${port}/v1/chat/completions` };
}

/**
 * Why startRun refused a start on an environment at its concurrency limit.
 * A bare "environment is busy" reads as a mystery on the phone exactly when
 * the operator taps Start again because nothing seems to be happening — the
 * approval card sits unanswered above. Name what holds the slot and how to
 * free it: a pending card names itself (and that silence ends it), anything
 * else is a task that has not finished yet.
 */
function describeBusy(active) {
  const pending = active.find((run) => run.approvalId);
  if (pending) {
    return (
      `environment is busy — run ${pending.runId} is waiting for your approval; ` +
      'approve or deny its card first (an unanswered card ends by itself)'
    );
  }
  return (
    `environment is busy — task ${active[0].runId} has not finished yet; ` +
    'cancel it from Recent runs or wait for it to complete'
  );
}

/**
 * The one-line summary the phone's approval card shows, per risk class.
 * Anything unmapped falls back to the launcher's generic text.
 */
const APPROVAL_SUMMARY = {
  workspace_write: 'This task can modify files in its workspace — approve to let it start.',
  host_write: 'This task can write outside its workspace — approve to let it start.',
  credential: 'This task wants access to credentials — approve to let it start.',
  install: 'This task wants to install software — approve to let it start.',
  update: 'This task wants to update software — approve to let it start.',
  plugin: 'This task wants to install a plugin — approve to let it start.',
  system: 'This task wants to change system state — approve to let it start.',
  destructive: 'This task may delete or overwrite data — approve to let it start.',
  bypass: 'This task asks to bypass safety controls — approve only if you trust it.',
};

/**
 * The one line a tray notice can show for a run verdict. The supervisor
 * already had the failure message and the cancel reason; the notifier never
 * saw them, so a rich-body device got a title and a blank body.
 */
function runEventText(state, payload = {}) {
  if (typeof payload.message === 'string' && payload.message.trim()) return payload.message.trim();
  if (typeof payload.reason === 'string' && payload.reason.trim()) return payload.reason.trim();
  if (state === 'failed' && payload.exitCode != null) return `exited ${payload.exitCode}`;
  return null;
}

function createOutputPump(emit) {
  const decoders = new Map();

  function decodeInto(stream, buffer, final = false) {
    let decoder = decoders.get(stream);
    if (!decoder) {
      decoder = new TextDecoder('utf-8');
      decoders.set(stream, decoder);
    }
    const text = decoder.decode(buffer, { stream: !final });
    for (let i = 0; i < text.length; ) {
      let end = Math.min(i + MAX_OUTPUT_CHARS, text.length);
      // Never cut between the halves of a surrogate pair.
      if (end < text.length) {
        const code = text.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) end -= 1;
      }
      emit(stream, text.slice(i, end));
      i = end;
    }
  }

  return {
    push(stream, buffer) {
      decodeInto(stream, buffer);
    },
    flush() {
      for (const stream of decoders.keys()) decodeInto(stream, undefined, true);
    },
  };
}

/**
 * Human wording for a spawn that never started. A missing cwd surfaces as a
 * bare "spawn ENOENT" — true but useless on a phone. When the workspace the
 * run was pinned to has vanished between the pre-flight check and the spawn
 * (deleted while its approval card sat open, for instance), say so and name
 * the path; otherwise pass the OS message through untouched.
 */
function spawnFailureMessage(error, workspacePath) {
  if (error?.code === 'ENOENT' && !existsSync(workspacePath)) {
    return `workspace directory disappeared before the task could start: ${workspacePath}`;
  }
  return error.message;
}

export class CliEnvironmentService {
  constructor({
    store,
    registry,
    jobFactory = createWindowsJob,
    approvals = new ApprovalService(),
    spawnImpl = nodeSpawn,
    approvalTimeoutMs = 120_000,
    // Resolves an environment's credentialBindings into the CLI's environment
    // at run start. Optional so existing constructions keep working; without
    // it no binding resolves and none is injected — matching backend-manager.
    vault = null,
    // Directory for the durable run archive (null = memory-only, as before).
    // When set, every run's events are appended to disk and init() reloads
    // finished history at startup, so discovery + replay survive a restart.
    archiveDir = null,
    // Observer for push-worthy run transitions (Solution A): called with
    // `{ trigger: 'approval'|'run', runId, state?, environmentId, ... }`
    // when an approval card goes up and when a run reaches its verdict.
    // Fire-and-forget — a throwing or rejecting observer must never break
    // the run it reports on.
    onRunEvent = null,
    // Finished runs kept answerable in memory per environment; older ones are
    // evicted and their events keep replaying from the archive.
    maxRetainedRuns = DEFAULT_MAX_RETAINED_RUNS,
    // Endpoints for a run whose caller names none. When set, this is the port
    // the listener actually bound and beats VERSUTUS_GATE_PORT, which only ever
    // asked `start` for a port (`--port` wins over it, and port 0 picks its own)
    // — a variable that disagrees would hand runs a URL nothing listens on.
    defaultEndpoints = null,
  } = {}) {
    this.store = store;
    this.registry = registry;
    this.jobFactory = jobFactory;
    this.approvals = approvals;
    this.spawnImpl = spawnImpl;
    this.vault = vault;
    this.onRunEvent = typeof onRunEvent === 'function' ? onRunEvent : null;
    // How long a run may sit in front of an unanswered approval card before
    // it is ruled denied and its slot freed.
    this.approvalTimeoutMs = approvalTimeoutMs;
    this.runs = new Map();
    // Live (not yet finished) run ids per environment. The runs map answers
    // history questions; this one answers "is the slot free" and "is the
    // environment still busy", and both are on the start/finish path — so
    // neither may cost a walk over every run this process ever started.
    this.liveRuns = new Map();
    // Start requests between their synchronous reservation and the moment
    // their run is registered in liveRuns, per environment. A ticket taken
    // before the first await is what stops two starts from both passing the
    // concurrency check above a single free slot.
    this.pendingStarts = new Map();
    this.startTickets = 0;
    this.runSeq = 0;
    this.maxRetainedRuns = Math.max(1, Number(maxRetainedRuns) || 0);
    this.defaultEndpoints = defaultEndpoints;
    this.environmentState = new Map();
    this.archive = archiveDir ? createRunArchive(archiveDir) : null;
    this.initPromise = null;
  }

  /**
   * Load archived run history back into the in-memory runs map so listRuns()
   * and events() answer for runs that finished under a previous Gate process.
   * A run whose process died with the Gate — no terminal event on disk — is
   * closed honestly as run.failed naming what happened, and that verdict is
   * persisted so later restarts see a stable, terminal record. Safe (and
   * cheap) to call more than once; the server awaits it before listening.
   */
  async init() {
    if (!this.archive) return;
    if (!this.initPromise) this.initPromise = this.hydrateArchive();
    await this.initPromise;
  }

  async hydrateArchive() {
    const restored = await this.archive.load();
    for (const { meta, events } of restored) {
      if (this.runs.has(meta.runId)) continue;
      const logEvents = [...events];
      const last = logEvents.at(-1);
      if (!last || !/^run\.(completed|failed|cancelled)$/.test(last.type)) {
        logEvents.push({
          runId: meta.runId,
          sequence: (last?.sequence ?? 0) + 1,
          timestamp: new Date().toISOString(),
          type: 'run.failed',
          payload: { message: 'the Gate went down before this task finished' },
        });
        // Persist the synthesized verdict too, so the file always ends in a
        // terminal event no matter how many times the Gate restarts. Sync
        // write: it lands before load() could ever be called again.
        try {
          this.archive.append(meta.environmentId, meta.runId, logEvents.at(-1));
        } catch {
          // A persistence hiccup must not stop history from loading.
        }
      }
      this.runs.set(meta.runId, {
        runId: meta.runId,
        request: {
          environmentId: meta.environmentId,
          operation: meta.operation,
          input: meta.input,
          sandbox: meta.sandbox,
        },
        record: null,
        log: createEventLog(meta.runId, { events: logEvents }),
        startedAtMs: runStartedAtMs(meta),
        startSeq: (this.runSeq += 1),
        done: true,
        archived: true,
      });
    }
  }

  /**
   * The coarse state of one environment, with the probe that last saw it.
   * A probe merges rather than replaces: it reports what the CLI is, and says
   * nothing about the run holding the environment's slot. Overwriting `busy`
   * made a probe mid-run (`environments.check` from the phone, `start()` on a
   * reconnect) read as idle, and every reader of this Map believed it — the
   * app's Environments screen, `/env`, the manifest. A broken or missing CLI is
   * a fact about the environment itself and still wins.
   */
  recordState(id, state, probe) {
    const busy = state === 'ready' && this.activeRuns(id).length > 0;
    this.environmentState.set(id, { state: busy ? 'busy' : state, probe });
  }

  async check(id) {
    const record = await this.require(id);
    const adapter = this.registry.get(record.adapterId);
    const probe = await adapter.probe(record.executable.path, { record });
    const state = probe.state === 'ready' ? 'ready' : probe.state;
    // The manifest and the app's backend picker (backend-manager.describe())
    // read this Map for both the coarse state and the probed CLI version, so
    // the probe travels with the state rather than being discarded.
    this.recordState(id, state, probe);
    return { id, state, probe, record };
  }

  async start(id) {
    const checked = await this.check(id);
    if (checked.state === 'ready') this.recordState(id, 'ready', checked.probe);
    return checked;
  }

  async stop(id) {
    // A stop changes the state, not what the last probe found: the probed CLI
    // version stays readable while the environment is stopped.
    this.environmentState.set(id, { ...this.environmentState.get(id), state: 'stopped' });
    for (const run of this.activeRuns(id)) {
      await this.cancel(run.runId);
    }
    return { id, state: 'stopped' };
  }

  /**
   * A stopped environment takes no new runs.
   *
   * Stop is the operator's deliberate decision, and `check`/`start` are the
   * only paths that move an environment off `stopped` — the completion path
   * already refuses to overwrite it. Run admission did not: it wrote `busy`
   * unconditionally, so the next POST `/runs` silently restarted an
   * environment the operator had shut down. The refusal names the operation
   * that does restart it. It is checked again after the last await of a start
   * (see startRunReserved), because a Stop that lands while the probe or the
   * credential vault is answering has the same authority as this one.
   */
  assertNotStopped(id) {
    if (this.environmentState.get(id)?.state !== 'stopped') return;
    const error = new Error(
      `environment is stopped \u2014 start it first (Setup \u2192 Environments \u2192 Start, or /env start ${id})`,
    );
    error.code = 'environment_stopped';
    throw error;
  }

  /**
   * The runs still in flight on one environment, in start order. Sourced from
   * the live index rather than by filtering the whole runs map: a Gate with
   * weeks of history answers "is this environment busy" on every start, and
   * that question is about live runs only.
   */
  activeRuns(environmentId) {
    const ids = this.liveRuns.get(environmentId);
    if (!ids || ids.size === 0) return [];
    const runs = [];
    for (const runId of ids) {
      const run = this.runs.get(runId);
      if (run && !run.done) runs.push(run);
    }
    return runs;
  }

  /**
   * How many runs are in flight on this Gate, across every environment. The
   * widget's work line words this as runs, so it has to be counted as runs:
   * `environmentState` is keyed by environment, and three concurrent runs on
   * one environment are one entry there. Every environment that holds live runs
   * holds at least one id, so the count never over-reports.
   */
  liveRunCount() {
    let total = 0;
    for (const ids of this.liveRuns.values()) total += ids.size;
    return total;
  }

  /**
   * Take a run slot before the first await, then start.
   *
   * The concurrency limit lives on the environment record, which is only
   * readable after `require()` awaits — so a check made after that await let
   * two concurrent starts both see the same free slot and both register a run,
   * on a limit of one just as on a limit of eight. The synchronous ticket below
   * is the reservation; the check inside startRunReserved counts the tickets
   * taken before this one, so the earliest caller keeps the slot and the rest
   * are refused instead of oversubscribing it. The ticket is handed over to
   * `liveRuns` in the same synchronous step that registers the run (there are
   * no awaits between `trackLive` and the return), and released on every path
   * that never registers one — a failed probe, a missing workspace, a reused
   * run id and the rest — so a refusal never leaks a slot.
   */
  async startRun(request) {
    const reservation = this.reserveStartSlot(request.environmentId);
    try {
      return await this.startRunReserved(request, reservation);
    } finally {
      this.releaseStartSlot(reservation);
    }
  }

  async startRunReserved(request, reservation) {
    const record = await this.require(request.environmentId);
    // Before the probe and the workspace work, so a stopped environment is
    // refused by name rather than spending a probe (which could write a
    // `not_installed` over the state the operator set) on a run that cannot
    // be admitted.
    this.assertNotStopped(record.id);
    const active = this.activeRuns(request.environmentId);
    if (active.length + this.startsAhead(reservation) >= (record.lifecycle?.maxConcurrentRuns ?? 1)) {
      // No live run but an earlier start is still between its reservation and
      // its registration: name that, because no runId exists yet to name.
      const error = new Error(
        active.length
          ? describeBusy(active)
          : 'environment is busy \u2014 another task is starting; wait for it to begin or finish',
      );
      error.code = 'busy';
      throw error;
    }

    const workspace = assertWorkspaceAccess(
      record.workspacePolicy,
      request.workspacePath ?? record.workspacePolicy.defaultRoot,
    );
    // A workspace root that is not on disk cannot host a spawn: node reports
    // it as a bare "spawn ENOENT" after run.started, which reads as a mystery
    // failure on the phone. Refuse here, by name, before anything is emitted —
    // the same pre-flight honesty as the executable probe below.
    if (!existsSync(workspace.canonical)) {
      const error = new Error(
        `workspace directory does not exist: ${workspace.canonical} — ` +
        'create the folder or fix the environment\u2019s workspace root, then start again',
      );
      error.code = 'workspace_missing';
      throw error;
    }
    const adapter = this.registry.get(record.adapterId);
    const probe = await adapter.probe(record.executable.path, { record });
    if (probe.state !== 'ready') {
      this.recordState(record.id, probe.state, probe);
      // A bare state word ("environment not_installed") reads as a mystery on
      // the phone exactly when the operator must fix it blind. The probe
      // already named the reason — say it, plus the path it refers to.
      const error = new Error(
        `environment ${probe.state}: ${probe.message ?? 'not ready'} (${record.executable.path})`,
      );
      error.code = probe.state;
      throw error;
    }

    const runId = request.runId ?? `run-${randomBytes(6).toString('hex')}`;
    const startedAtMs = Date.now();
    // Resolve the operator's deliberate bindings before the child environment
    // is built, while a dead reference can still be named on the stream
    // before anything runs.
    const { credentials, unresolved } = await this.resolveRunCredentials(record);
    // The last await before anything is registered, archived or spawned. A
    // Stop that landed while the probe or the vault was reading is the same
    // decision as one that arrives before this call returns: refuse here,
    // before a run id is registered for anyone to cancel and before the event
    // log exists to replay. Past this point registration is synchronous, so
    // the `busy` write below cannot overtake a stop — it either sees this
    // refusal or the stop sees the tracked run and cancels it.
    this.assertNotStopped(record.id);
    // record() truncates the archive file, and runs.set would hand this id's
    // bookkeeping to the new run. Refuse an id that already names a run, in
    // memory or on disk. An id the Gate just generated, or a caller id that
    // is not there, still starts.
    if (this.runs.has(runId) || this.archive?.readRun(runId)) {
      const error = new Error(`run id already exists: ${runId}`);
      error.code = 'run_id_conflict';
      throw error;
    }
    // Every emitted event is mirrored to the disk archive (fire-and-forget —
    // persistence must never break or stall the live run; the write itself is
    // synchronous so file order always equals emit order), so this run stays
    // discoverable and replayable after the Gate restarts.
    const log = createEventLog(runId, {
      onEmit: this.archive
        ? (event) => this.archive.append(request.environmentId, runId, event)
        : undefined,
    });
    if (this.archive) {
      try {
        this.archive.record({
          runId,
          environmentId: request.environmentId,
          operation: request.operation,
          input: request.input,
          sandbox: request.sandbox,
          startedAt: new Date(startedAtMs).toISOString(),
          startedAtMs,
        });
      } catch {
        // Persistence must never block starting a run.
      }
    }
    const job = this.jobFactory();
    const childEnv = buildCliEnvironment(process.env, {
      environmentId: record.id,
      runId,
      providerRef: request.providerRef,
      audience: 'versutus-gate',
      endpoints: this.endpointsFor(),
      credentials,
    });
    const run = {
      runId,
      request,
      record,
      log,
      job,
      childEnv,
      workspace,
      adapter,
      startedAtMs,
      startSeq: (this.runSeq += 1),
      done: false,
    };
    this.runs.set(runId, run);
    this.trackLive(run);
    // Hand the reservation over to the live index in the same synchronous
    // step: there is no await between this line and the return, so no other
    // start can see both the run and its still-pending ticket.
    this.releaseStartSlot(reservation);
    // This is the write that used to restart an environment behind the
    // operator's back. Admission is proven at this exact synchronous point:
    // `assertNotStopped` ran after the last await and nothing since has
    // yielded, so a Stop either already refused this start or arrives later
    // and sees the tracked run to cancel.
    // Spread the entry the probe just wrote: the run changes the state to
    // `busy`, it does not erase the CLI version the same transition is read for.
    this.environmentState.set(record.id, { ...this.environmentState.get(record.id), state: 'busy' });
    log.emit({ type: 'run.started', payload: { operation: request.operation, sandbox: request.sandbox } });
    // A dead binding is not fatal (model routing can ride invocation tokens)
    // but the operator must see it in the run sheet at demo time — not only
    // in Gate-machine `gate doctor` output. References are named, never
    // values; resolved values travel only inside the child environment.
    for (const { variable, reference, error } of unresolved) {
      log.emit({
        type: 'run.note',
        payload: {
          level: 'warning',
          variable,
          reference,
          ...(error ? { code: error.code ?? 'credential_unreadable' } : {}),
          // A vault that could not be read is a different fix from a key that
          // was never saved, so the note says which one happened.
          message: error
            ? `${variable} is bound to ${reference} but the credential vault could not read it ` +
              `(${error.code ?? 'error'}: ${error.message}) — run \`gate doctor\`; this task starts without it.`
            : `${variable} is bound to ${reference} but no value is stored for that reference — ` +
              'set the key on the Providers screen or remove the binding; this task starts without it.',
        },
      });
    }

    /**
     * The invocation is the adapter's own contract — `codex exec`, `claude -p`,
     * `hermes -z`, `opencode run` — verified against each CLI's usage line.
     * Without it this service used to emit run.completed exitCode 0 without
     * ever spawning anything: a phone operator watched a task "succeed" with
     * no reply in it, which is exactly the silent-empty failure the Gate
     * exists to prevent.
     */
    const invocation = adapter.runInvocation?.(request.operation, request.input);
    if (!invocation) {
      queueMicrotask(() =>
        this.finish(run, 'run.failed', {
          message: `"${request.operation}" on adapter "${record.adapterId}" has no non-interactive invocation`,
        }),
      );
      return { runId, completed: this.wait(runId) };
    }

    /**
     * Consent is resolved in the background: the caller gets the runId at
     * once (the phone needs it to open the SSE stream that carries the
     * approval card), while nothing spawns until the operator decides.
     */
    queueMicrotask(() => {
      this.requestConsent(run, adapter)
        .then((permitted) => {
          if (permitted) this.execute(run, invocation.args);
        })
        .catch((error) => this.finish(run, 'run.failed', { message: error.message }));
    });
    return { runId, completed: this.wait(runId) };
  }

  /**
   * Human consent in front of the spawn. The operation's risk class goes
   * through the ApprovalService: read-only operations auto-approve, anything
   * that can write/execute/install emits `approval.required` and the run
   * holds (slot included) until the phone's Approve/Deny card is answered or
   * the timeout rules it denied.
   *
   * Risk comes from the adapter's declared operation table, but adapters name
   * operations natively (`exec` for Codex) while callers speak the generic
   * verbs the launcher offers (`prompt`). An undeclared verb is therefore not
   * refused outright — it asks first: only a declared read-only operation
   * skips the card, and the ApprovalService still fails closed on risk
   * classes it does not know.
   */
  async requestConsent(run, adapter) {
    const declared = adapter.operations?.[run.request.operation];
    const risk =
      typeof declared?.risk === 'string'
        ? declared.risk
        : run.request.operation === 'status'
          ? 'read'
          : 'workspace_write';
    const verdict = await this.approvals.normalize({
      type: risk,
      runId: run.runId,
      environmentId: run.request.environmentId,
      operation: run.request.operation,
      summary: APPROVAL_SUMMARY[risk] ?? 'This run needs your approval to continue.',
    });
    if (verdict.decision === 'approve') return true;
    if (verdict.decision === 'deny') {
      this.finish(run, 'run.failed', {
        message: `operation "${run.request.operation}" was refused by approval policy: ${verdict.reason ?? 'denied'}`,
      });
      return false;
    }

    run.approvalId = verdict.approvalId;
    const summary = APPROVAL_SUMMARY[verdict.type] ?? 'This run needs your approval to continue.';
    run.log.emit({
      type: 'approval.required',
      payload: {
        approvalId: verdict.approvalId,
        operation: run.request.operation,
        risk: verdict.type,
        summary,
      },
    });
    // The phone may be in a pocket: the approval card going up is the
    // moment a push must go out, while the run still holds its slot.
    this.emitRunEvent({
      trigger: 'approval',
      runId: run.runId,
      environmentId: run.request.environmentId,
      operation: run.request.operation,
      text: summary,
    });

    let timedOut = false;
    const timer = setTimeout(() => {
      // Nobody answered: rule it denied so the slot frees and the run ends
      // honestly instead of waiting forever.
      timedOut = true;
      this.approvals.decide(verdict.approvalId, 'deny');
    }, this.approvalTimeoutMs);
    timer.unref?.();
    let ruling = null;
    try {
      ruling = await this.approvals.waitForDecision(verdict.approvalId);
    } finally {
      clearTimeout(timer);
    }
    run.approvalId = null;

    if (ruling?.decision === 'approve') return true;
    this.finish(run, 'run.cancelled', {
      reason: timedOut ? 'approval timed out' : 'approval denied',
    });
    return false;
  }

  execute(run, args) {
    const { command, prefix } = spawnCommand(run.record.executable.path);
    let child;
    try {
      child = this.spawnImpl(command, [...prefix, ...args], {
        cwd: run.workspace.canonical,
        env: run.childEnv,
        // Nothing is ever written to a task's stdin, and a CLI that reads it to
        // EOF before starting (`opencode run` does) hung forever on an open
        // pipe: ~4.6 s with stdin closed, nothing after 20 s with it open.
        // 'ignore' hands the child /dev/null (NUL on Windows) -- immediate EOF.
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      this.finish(run, 'run.failed', { message: error.message });
      return;
    }
    // Registered before any event can fire so cancel() kills this child.
    run.job.add(child);
    // Kept for the runs list: a mid-flight run advertises the OS pid of the
    // process doing the work, so a stuck run can be identified — and a
    // cancelled one proven dead — outside the Gate's own bookkeeping.
    run.child = child;

    /**
     * The one bound a running task has. An approval card times out on its
     * own, but once the CLI is live nothing used to stop it: a hung task
     * held the environment's single run slot forever, and the operator's
     * only signal was a "busy" refusal naming it. When the record sets
     * lifecycle.maxRunSeconds, the Gate itself stops the tree when that
     * budget is spent and says so by name. Absent = no limit, exactly as
     * before, so no existing record changes behavior.
     */
    const maxRunSeconds = run.record.lifecycle?.maxRunSeconds;
    if (Number.isInteger(maxRunSeconds) && maxRunSeconds > 0) {
      run.timeLimitTimer = setTimeout(() => {
        if (run.done || run.nativeCancel) return;
        this.stopTimedOutRun(run, maxRunSeconds);
      }, maxRunSeconds * 1000);
      run.timeLimitTimer.unref?.();
    }

    const pump = createOutputPump((stream, text) => {
      run.log.emit({ type: 'run.output', payload: { stream, text } });
    });
    child.stdout?.on('data', (chunk) => pump.push('stdout', chunk));
    child.stderr?.on('data', (chunk) => pump.push('stderr', chunk));
    child.on('error', (error) => {
      if (run.done || run.nativeCancel) return;
      this.finish(run, 'run.failed', { message: spawnFailureMessage(error, run.workspace.canonical) });
    });
    child.on('close', (code) => {
      pump.flush();
      // A killed child reports a nonzero/null code; cancel() already emitted
      // the terminal event, and finish() would refuse a second one anyway.
      if (run.done || run.nativeCancel) return;
      if (code === 0) this.finish(run, 'run.completed', { exitCode: 0 });
      else this.finish(run, 'run.failed', { exitCode: code ?? null });
    });
  }

  /**
   * Credentials the operator deliberately bound to this environment, resolved
   * exactly like backend-manager.resolveCredentials and doctor: a binding
   * "resolves" only when the vault returns a non-empty string for its
   * reference. A missing value and an unreadable one are both unresolved, but
   * they are reported as the different problems they are. The unresolved ones
   * are reported, not fatal — each is named on the run stream so the operator
   * sees it in the sheet during the demo.
   */
  async resolveRunCredentials(record) {
    const bindings = Object.entries(record.credentialBindings ?? {});
    if (!bindings.length || !this.vault) return { credentials: {}, unresolved: [] };
    const credentials = {};
    const unresolved = [];
    for (const [variable, reference] of bindings) {
      let value;
      let error;
      try {
        value = await this.vault.get(reference);
      } catch (caught) {
        error = { code: caught?.code, message: caught?.message ?? String(caught) };
      }
      if (typeof value === 'string' && value) {
        credentials[variable] = value;
        continue;
      }
      // `vault.get` answers `undefined` both for a key that was never written
      // and for a blob it holds but cannot read (a Windows sharing violation, a
      // file replaced by a directory, an undecryptable entry). Only `inspect`
      // tells the two apart, so ask it before the note calls this "no value is
      // stored" — the remedy for an unreadable key is not to set it again.
      if (!error && typeof this.vault.inspect === 'function') {
        try {
          const probe = await this.vault.inspect(reference);
          if (probe?.present && probe.readable === false) {
            error = {
              code: probe.error?.code ?? 'credential_unreadable',
              message: probe.error?.message ?? 'the stored credential could not be read',
            };
          }
        } catch (caught) {
          error = { code: caught?.code, message: caught?.message ?? String(caught) };
        }
      }
      unresolved.push({ variable, reference, ...(error ? { error } : {}) });
    }
    return { credentials, unresolved };
  }

  /**
   * The event stream for one run.
   *
   * `signal` is the unsubscribe: abort it when the viewer goes away. `return()`
   * on the returned stream cannot do it — the log's generator re-parks at a
   * fresh await on every pass, so a queued return is never honoured and the
   * subscriber would stay parked for the life of the run.
   */
  events(runId, { signal } = {}) {
    const run = this.runs.get(runId);
    if (run) return run.log.stream(signal);
    // Retention only drops a run from memory, never from the archive, so a
    // replay of an evicted run is answered from disk. An id that is in neither
    // is still an unknown run, exactly as before.
    const evicted = this.archive?.readRun(runId);
    if (!evicted) throw new Error(`unknown run ${runId}`);
    return createEventLog(runId, { events: evicted.events }).stream(signal);
  }

  /**
   * Summaries for the runs retained on an environment, newest first. This is
   * how a phone finds its way back to a run after the SSE connection dropped:
   * the event stream replays from sequence 0 to any subscriber, but only if
   * the caller can rediscover the run id. Runs finished under this process
   * come from memory; runs from earlier Gate processes were rehydrated from
   * the disk archive by init(), so history survives a restart.
   */
  listRuns(environmentId, limit = 50) {
    // One pass, and only this environment's runs are ever copied: the map holds
    // every run this process remembers, and a phone asking for the newest page
    // has no use for the rest. Each summary reads just its run's last event
    // rather than copying its whole log.
    const matching = [];
    for (const run of this.runs.values()) {
      if (run.request.environmentId === environmentId) matching.push(run);
    }
    matching.sort(newestFirst);
    return matching.slice(0, limit).map((run) => {
      const last = run.log.lastEvent();
      const terminal = last && /^run\.(completed|failed|cancelled)$/.test(last.type) ? last : null;
      const exitCode =
        terminal && typeof terminal.payload.exitCode === 'number' ? terminal.payload.exitCode : null;
      return {
        runId: run.runId,
        environmentId: run.request.environmentId,
        operation: run.request.operation,
        state: terminal ? terminal.type.slice(4) : last ? 'running' : 'starting',
        startedAt: new Date(run.startedAtMs).toISOString(),
        endedAt: terminal ? terminal.timestamp : null,
        exitCode,
        // OS pid of the spawned CLI while the run is mid-flight; null once
        // finished so a stale pid is never mistaken for a live one.
        pid: !run.done && run.child?.pid ? run.child.pid : null,
      };
    });
  }

  /**
   * A ruling on one of this run's approvals.
   *
   * An id the Gate no longer holds — a second tap, a second device, or any tap
   * after a restart, the table being in memory — is a refusal, never a ruling:
   * `ApprovalService.decide` answers `{ decision: 'deny', reason: 'unknown
   * approval' }` for it, which a route that echoed the result turned into a
   * 200 reading `deny` whatever the operator tapped. Same refusal as the inbox
   * RPC (approvals/rpc.mjs), and the run the caller named is checked too, so an
   * approval id belonging to another run cannot be decided through this one.
   */
  async approve(runId, approvalId, decision) {
    const entry = this.approvals.get(approvalId);
    if (!entry || entry.request?.voiceDeviceId || (runId && entry.request?.runId && entry.request.runId !== runId)) {
      const error = new Error(`Unknown approval "${approvalId ?? ''}"`);
      error.status = 404;
      error.code = 'unknown_approval';
      throw error;
    }
    return this.approvals.decide(approvalId, decision);
  }

  async cancel(runId) {
    const run = this.runs.get(runId);
    if (!run || run.done) return { cancelled: false };
    run.nativeCancel = true;
    if (run.approvalId) {
      // A run waiting for consent has no process to kill yet; ruling the
      // approval denied releases the waiting supervisor, and finish() below
      // emits the (single) terminal event.
      this.approvals.decide(run.approvalId, 'deny');
    }
    // `finally`, not after the await: terminate() is the only fallible call here
    // (a Windows job-object failure is the realistic one), and a throw left the
    // run in `supervisor.runs` as running for the life of the process — the
    // child that later exits cannot finish it either, because nativeCancel is
    // already down. The environment then read as busy and listed a run nobody
    // could stop. Same shape as stopTimedOutRun below.
    try {
      await run.job.terminate();
      // A resolved terminate() only says the kill was requested. Ownership of
      // the child does not end until that child has actually exited, so the
      // verdict and the freed slot must not overtake it.
      await this.awaitChildExit(run.child);
    } finally {
      this.finish(run, 'run.cancelled', { reason: 'cancelled' });
    }
    return { cancelled: true };
  }

  /**
   * The time-limit twin of cancel(): same tree kill, different verdict. The
   * run ends failed — the task did not finish — and the message names the
   * budget and the way to change it, so the phone shows a reason instead of
   * a mystery exit code. nativeCancel goes down first so the child's own
   * close event can never win the race and report a bare nonzero exit.
   */
  async stopTimedOutRun(run, maxRunSeconds) {
    run.nativeCancel = true;
    try {
      await run.job.terminate();
      // Same boundary as cancel(): a killed child is not gone until its exit
      // is observed. Emitting run.failed or freeing the slot earlier would
      // claim a teardown that has not happened yet and let the next run start
      // beside the process this one still owns.
      await this.awaitChildExit(run.child);
    } finally {
      this.finish(run, 'run.failed', {
        message:
          `task exceeded its ${maxRunSeconds}s time limit and was stopped — ` +
          'raise or remove lifecycle.maxRunSeconds on the environment to allow longer tasks',
      });
    }
  }

  /**
   * Resolve once this run's own child has really exited.
   *
   * `terminate()` stops the tree, but its resolution is the end of the kill
   * request, not proof that the child is gone: on Windows `taskkill` returns
   * and `child.kill()` only signals, while the parent's `exit` event (and the
   * `exitCode`/`signalCode` it carries) arrives on a later loop turn. Waiting
   * here is what keeps the terminal event and the environment's slot behind
   * the teardown they claim. `close` is the fallback for a child that failed to
   * spawn and will never emit `exit`; whichever fires first wins and both
   * listeners are removed. A run still waiting for approval has no child yet.
   */
  async awaitChildExit(child) {
    if (!child) return;
    // A real ChildProcess always carries these (null while it runs), and so
    // must any double that claims to model one. A plain emitter without either
    // has no exit to observe, so waiting would hang forever rather than prove
    // anything.
    if (!('exitCode' in child) && !('signalCode' in child)) return;
    if (child.exitCode !== null && child.exitCode !== undefined) return;
    if (child.signalCode !== null && child.signalCode !== undefined) return;
    if (typeof child.once !== 'function') return;
    await new Promise((resolve) => {
      const settle = () => {
        child.removeListener?.('exit', settle);
        child.removeListener?.('close', settle);
        resolve();
      };
      child.once('exit', settle);
      child.once('close', settle);
    });
  }

  async wait(runId) {
    const events = [];
    for await (const event of this.events(runId)) events.push(event);
    return events.at(-1);
  }

  /**
   * The endpoints a run is told to route its model call through. They come
   * from the Gate's own configuration, never from the request body: a caller
   * able to name them could point the CLI's callback — and the invocation
   * token riding in its environment — at any host. The port the listener
   * actually bound is the truth and wins when it is known; VERSUTUS_GATE_PORT
   * only asks `start` for a port (an explicit --port beats it, and port 0 picks
   * an ephemeral one), so preferring it can hand runs a URL nothing listens on.
   * It stands in only where no bound port was published, and when neither names
   * one the chat variable is left out entirely: a CLI that finds no endpoint
   * stops, while one handed a portless URL believes the Gate is on port 80
   * and fails somewhere else entirely.
   */
  endpointsFor() {
    return this.defaultEndpoints ?? chatEndpointForPort(process.env.VERSUTUS_GATE_PORT) ?? undefined;
  }

  reserveStartSlot(environmentId) {
    const ticket = (this.startTickets += 1);
    let tickets = this.pendingStarts.get(environmentId);
    if (!tickets) {
      tickets = new Set();
      this.pendingStarts.set(environmentId, tickets);
    }
    tickets.add(ticket);
    return { environmentId, ticket };
  }

  releaseStartSlot(reservation) {
    const tickets = this.pendingStarts.get(reservation.environmentId);
    if (!tickets) return;
    tickets.delete(reservation.ticket);
    if (tickets.size === 0) this.pendingStarts.delete(reservation.environmentId);
  }

  /** Reservations taken before this one, in ticket order: they win the slot. */
  startsAhead(reservation) {
    const tickets = this.pendingStarts.get(reservation.environmentId);
    if (!tickets) return 0;
    let ahead = 0;
    for (const ticket of tickets) if (ticket < reservation.ticket) ahead += 1;
    return ahead;
  }

  trackLive(run) {
    const environmentId = run.request.environmentId;
    let ids = this.liveRuns.get(environmentId);
    if (!ids) {
      ids = new Set();
      this.liveRuns.set(environmentId, ids);
    }
    ids.add(run.runId);
  }

  untrackLive(run) {
    const ids = this.liveRuns.get(run.request.environmentId);
    if (!ids) return;
    ids.delete(run.runId);
    if (ids.size === 0) this.liveRuns.delete(run.request.environmentId);
  }

  /**
   * Evict the oldest finished runs once an environment has more of them than
   * the retention cap. A live run is never evicted — its slot, its child and
   * its stream are still live — and an evicted run keeps replaying from the
   * archive, which holds every event of every run it kept.
   */
  retainFinishedRuns(environmentId) {
    const finished = [];
    for (const run of this.runs.values()) {
      if (run.request.environmentId === environmentId && run.done) finished.push(run);
    }
    const excess = finished.length - this.maxRetainedRuns;
    if (excess <= 0) return;
    finished.sort(oldestFirst);
    for (const stale of finished.slice(0, excess)) this.runs.delete(stale.runId);
  }

  finish(run, type, payload) {
    if (run.done) return;
    // The run reached a verdict before its time budget: disarm the watchdog
    // so a fast task never leaves a stray timer behind.
    if (run.timeLimitTimer) {
      clearTimeout(run.timeLimitTimer);
      run.timeLimitTimer = null;
    }
    run.done = true;
    this.untrackLive(run);
    run.log.emit({ type, payload });
    // A run that ends does not get to undo a state the caller set while it was
    // in flight. Stopping an environment cancels its runs, so the last of those
    // cancellations used to overwrite the `stopped` the caller was just told
    // with `ready` — and the manifest, /v1/backends and the app's Environments
    // screen all read this Map, so the state the user set was the state they
    // lost. `check`/`start` are what move an environment off `stopped`.
    const environmentId = run.request.environmentId;
    if (this.environmentState.get(environmentId)?.state !== 'stopped') {
      // Keep whatever the last probe reported alongside the coarse state: a run
      // finishing is not a fresh probe and says nothing about the CLI itself.
      this.environmentState.set(environmentId, {
        ...this.environmentState.get(environmentId),
        state: this.activeRuns(environmentId).length ? 'busy' : 'ready',
      });
    }
    // A verdict the operator did not watch happen locally still deserves a
    // tray notice: completed, failed and cancelled all report here.
    const state = type === 'run.completed' ? 'completed'
      : type === 'run.failed' ? 'failed'
      : type === 'run.cancelled' ? 'cancelled' : null;
    if (state) {
      const text = runEventText(state, payload);
      this.emitRunEvent({
        trigger: 'run',
        runId: run.runId,
        state,
        environmentId: run.request.environmentId,
        ...(text ? { text } : {}),
      });
    }
    // Only now, with the verdict emitted and every observer notified: the run
    // needs nothing more, and `childEnv` is the operator's decrypted provider
    // keys. Nothing reads these after finish() — the child is either gone or
    // unreachable, cancel() and the watchdog return early on a finished run,
    // and listRuns reports no pid for one — so a run that finished last month
    // stops holding its secrets in the heap.
    run.childEnv = null;
    run.child = null;
    run.job = null;
    this.retainFinishedRuns(run.request.environmentId);
  }

  /** Fire-and-forget report to the push observer; never throws. */
  emitRunEvent(event) {
    if (!this.onRunEvent) return;
    try {
      const result = this.onRunEvent(event);
      result?.catch?.(() => {});
    } catch {
      // A broken observer must never break the run it reports on.
    }
  }

  async require(id) {
    const record = await this.store.get(id);
    if (!record) {
      const error = new Error(`environment "${id}" not found`);
      error.code = 'environment_not_found';
      throw error;
    }
    return record;
  }
}
