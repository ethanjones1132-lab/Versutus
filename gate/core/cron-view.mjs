/**
 * Cron transparency: turning what Hermes holds into what an operator can read.
 *
 * Hermes carries 36 fields per job plus a `latest_execution`, and wrote every
 * run to a session named `cron_<jobId>_<yyyymmdd>_<hhmmss>` until November
 * 2026. Since then a run's session is `local-<hash>`, and what links it to its
 * job is the title Hermes gives it when it ends. Both are host conventions,
 * not domain facts, so they are decoded here rather than in the phone. The app
 * asks the Gate for cron; it never learns how Hermes spells a session id.
 *
 * Everything degrades instead of throwing: an older gateway that reports none
 * of these fields still yields a usable row, with absent values reading as
 * unknown rather than as confident falsehoods.
 */

/** `cron_<jobId>_<date>_<time>` → its parts, or null when it is not a run. */
export function parseCronSessionId(sessionId) {
  const match = /^cron_([0-9a-zA-Z]+)_(\d{8}_\d{6})$/.exec(String(sessionId ?? ''));
  if (!match) return null;
  return { jobId: match[1], at: match[2] };
}

/** A session id of the newer kind. It names no job: only its session can say it was a scheduled run. */
export function isLocalSessionId(sessionId) {
  return /^local-[0-9a-zA-Z]+$/.test(String(sessionId ?? ''));
}

/** A job's name as Hermes writes it into its runs' titles: spaces closed up, cut at 60 characters. */
function titleBase(job) {
  const name = String(job?.name || job?.prompt || job?.id || 'cron job');
  return [...name.trim().split(/\s+/).join(' ')].slice(0, 60).join('').trim() || `cron ${job?.id}`;
}

/** What Hermes adds after the name: when the run ended, and a number when that title was taken. */
const TITLE_TAIL = /^ · \S+ \d{2} \d{2}:\d{2}(?: #\d+)?$/;

/**
 * Which of these jobs a `local-…` session was a run of, by its title, or null.
 * Hermes writes "<job name> · Dec 24 12:18", or "cron <job id>" when that
 * fails. Two jobs sharing a name leave it unanswered rather than guessed.
 */
export function jobIdFromTitle(session, jobs) {
  if (session?.source !== 'cron' || !isLocalSessionId(session.id) || typeof session.title !== 'string') return null;
  const { title } = session;
  const byId = /^cron ([0-9a-zA-Z]+)(?: \S+)?$/.exec(title);
  if (byId && jobs.some((job) => String(job?.id) === byId[1])) return byId[1];
  const named = jobs.filter((job) => {
    const base = titleBase(job);
    return title.startsWith(base) && TITLE_TAIL.test(title.slice(base.length));
  });
  return named.length === 1 ? String(named[0].id) : null;
}

/** A start time in the older ids' own form, so runs of both kinds sort together. */
function stampOf(startedAt) {
  const date = new Date(startedAt ?? NaN);
  if (Number.isNaN(date.getTime())) return null;
  const two = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}_${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`;
}

/**
 * The Bot a routine belongs to. Versutus namespaces a Bot's jobs
 * `[bot:<name>] <title>` (ADR 0005 vocabulary); anything else belongs to the
 * gateway itself and gets a null owner rather than an invented one.
 */
export function parseRoutineOwner(name) {
  const text = String(name ?? '');
  const match = /^\[bot:([^\]]+)\]\s*(.*)$/.exec(text);
  if (!match) return { botId: null, title: text };
  return { botId: match[1], title: match[2].trim() };
}

/** What `error` says when the host recorded a failure but wrote no detail. */
const ERROR_MARKER = 'error';

/** One past or in-flight run, from the session that recorded it. `jobs` places the ones their id does not. */
export function toCronRunView(session, jobs = []) {
  const titled = parseCronSessionId(session?.id) ? null : jobIdFromTitle(session, jobs);
  const parsed = titled ? { jobId: titled, at: stampOf(session.started_at) } : parseCronSessionId(session?.id);
  if (!parsed) return null;
  const finishedAt = session.ended_at ?? null;
  // An end time says the run stopped, not that it succeeded. Hermes records
  // `end_reason: 'error'` for a failed run, so reporting "completed" here
  // would hand history, widgets and the phone a false success. A session with
  // no end is still going, whatever reason it is carrying.
  const endErrors = {
    error: ERROR_MARKER,
    cron_incomplete_no_output: 'It ended without an answer.',
    startup_orphan_reap: 'Cut off before it finished',
    ws_orphan_reap: 'Cut off before it finished',
  };
  const failed = Boolean(finishedAt) && Object.hasOwn(endErrors, session.end_reason);
  const detail = typeof session.error === 'string' && session.error.trim() ? session.error : null;
  return {
    id: session.id,
    jobId: parsed.jobId,
    at: parsed.at,
    startedAt: session.started_at ?? null,
    finishedAt,
    // A cron session with no end is still going. The job's own
    // latest_execution is authoritative for the *newest* run; this keeps
    // history rows honest without a second lookup.
    status: failed ? 'failed' : finishedAt ? 'completed' : 'running',
    turnCount: session.message_count ?? 0,
    error: failed ? (session.end_reason === 'error' ? detail ?? ERROR_MARKER : endErrors[session.end_reason]) : null,
  };
}

/** Every run belonging to one job, newest first. */
export function runsForJob(jobId, sessions, jobs = []) {
  const wanted = String(jobId ?? '');
  if (!wanted) return [];
  return (sessions ?? [])
    .map((session) => toCronRunView(session, jobs))
    .filter((run) => run && run.jobId === wanted)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/**
 * Job ids that have run history but no surviving job — a deleted or renamed
 * cron still leaves readable transcripts, and hiding them would be a smaller
 * truth than the operator already has.
 */
export function orphanJobIds(sessions, jobs) {
  const live = new Set((jobs ?? []).map((job) => String(job?.id)));
  const seen = new Set();
  for (const session of sessions ?? []) {
    const parsed = parseCronSessionId(session?.id);
    if (parsed && !live.has(parsed.jobId)) seen.add(parsed.jobId);
  }
  return [...seen];
}

const asList = (value) => (Array.isArray(value) ? value : []);
const orNull = (value) => (value === undefined || value === '' ? null : value);

/** Hermes stores parsed schedules; older gateways return the original text. */
function scheduleText(schedule) {
  if (typeof schedule === 'string') return schedule || null;
  if (!schedule || typeof schedule !== 'object') return null;
  if (schedule.kind === 'cron' && typeof schedule.expr === 'string') return schedule.expr || null;
  if (schedule.kind === 'once' && typeof schedule.run_at === 'string') return schedule.run_at || null;
  if (schedule.kind === 'interval' && Number.isFinite(schedule.minutes) && schedule.minutes > 0) {
    return `every ${schedule.minutes}m`;
  }
  return null;
}

/**
 * The curated view, with the untouched record attached.
 *
 * Curated leads because 36 raw fields answer no question quickly; `raw` rides
 * along so "show raw record" can never become a curated lie. The prompt itself
 * travels in full — it is the whole point of transparency — with its length
 * reported so a client can collapse it without measuring first.
 */
export function toCronJobView(job) {
  if (!job || !job.id) return null;
  const { botId, title } = parseRoutineOwner(job.name);
  const execution = job.latest_execution ?? null;
  const prompt = typeof job.prompt === 'string' ? job.prompt : '';
  return {
    id: String(job.id),
    title,
    name: orNull(job.name),
    botId,
    schedule: scheduleText(job.schedule),
    scheduleDisplay: typeof job.schedule_display === 'string' ? orNull(job.schedule_display)
      : typeof job.schedule?.display === 'string' ? orNull(job.schedule.display) : null,
    nextRunAt: orNull(job.next_run_at),
    lastRunAt: orNull(job.last_run_at),
    lastStatus: orNull(job.last_status),
    lastError: orNull(job.last_error),
    lastDeliveryError: orNull(job.last_delivery_error),
    failureStreak: job.failure_streak ?? 0,
    state: orNull(job.state),
    paused: job.enabled === false || Boolean(job.paused_at),
    pausedReason: orNull(job.paused_reason),
    cooldownUntil: orNull(job.cooldown_until),
    cooldownReason: orNull(job.cooldown_reason),
    model: orNull(job.model),
    provider: orNull(job.provider),
    toolsets: asList(job.enabled_toolsets),
    workdir: orNull(job.workdir),
    deliver: orNull(job.deliver),
    origin: orNull(job.origin),
    prompt,
    promptLength: prompt.length,
    running: execution?.status === 'running',
    latestExecution: execution,
    raw: job,
  };
}

/** A transcript turn, in the shape the chat surfaces already parse. */
export function toCronTurn(message) {
  if (!message) return null;
  const content = Array.isArray(message.content)
    ? message.content.filter((part) => part?.type === 'text').map((part) => part.text).join('')
    : typeof message.content === 'string'
      ? message.content
      : '';
  const toolName = Array.isArray(message.tool_calls) && message.tool_calls.length > 0
    ? (message.tool_calls[0]?.name ?? message.tool_calls[0]?.function?.name ?? null)
    : null;
  return {
    id: String(message.id ?? ''),
    role: message.role ?? 'assistant',
    text: content,
    at: message.timestamp ?? null,
    toolName,
  };
}
