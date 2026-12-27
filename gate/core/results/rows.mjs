import { routineKey, runFailed } from '../alerts/routines.mjs';
import { jobIdFromTitle, parseCronSessionId, parseRoutineOwner } from '../cron-view.mjs';
import { reasonFor } from './reasons.mjs';

const MATCH_MS = 5000;
const recordTime = (value) => typeof value === 'number'
  ? Number.isFinite(value) ? Math.round(value < 1e12 ? value * 1000 : value) : null
  : Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const sessionTime = (value) => typeof value === 'number' && Number.isFinite(value) ? value
  : Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
const close = (a, b) => a != null && b != null && Math.abs(a - b) <= MATCH_MS;
const stopped = (status) => /^(?:cancell?ed|stopped)$/i.test(status ?? '');
const finished = (status) => /^(?:completed|complete|finished|success|succeeded|ok)$/i.test(status ?? '');
const ownerOf = (session, jobs) => parseCronSessionId(session.id)?.jobId ?? jobIdFromTitle(session, jobs);

function chatOutcome(chat) {
  if (chat.end_reason === 'cron_complete') return { end: 'finished' };
  if (chat.end_reason === 'cron_incomplete_no_output') return { end: 'failed', why: reasonFor('empty response') };
  if (chat.end_reason === 'error') return { end: 'failed', why: reasonFor(chat.error) };
  if (stopped(chat.end_reason)) return { end: 'stopped' };
  return { end: 'cut-off', why: { text: 'Cut off before it finished' } };
}

function recordOutcome(execution, chat) {
  if (stopped(execution.status)) return { end: 'stopped' };
  if (runFailed(execution.status)) return { end: 'failed', why: reasonFor(execution.error) };
  if (finished(execution.status)) return { end: 'finished' };
  if (chat?.end_reason === 'cron_complete') return { end: 'finished' };
  return { end: 'cut-off', why: { text: 'Cut off before it finished' } };
}

export function rowsFrom({ backendId, scopeBotId, job, execution, sessions = [], jobs = [job] }) {
  const jobId = String(job.id);
  const { botId, title } = parseRoutineOwner(job.name);
  const common = {
    routine: routineKey({ backendId, scopeBotId, id: jobId }),
    name: title || jobId,
    backendId,
    ...(scopeBotId || botId ? { botId: scopeBotId || botId } : {}),
  };
  const chats = sessions.filter((s) => !s.parent_session_id && sessionTime(s.started_at) != null && sessionTime(s.ended_at) != null);
  const ownChats = chats.filter((s) => ownerOf(s, jobs) === jobId);
  const rows = [];
  const startedAt = recordTime(execution?.started_at);
  const endedAt = recordTime(execution?.finished_at ?? execution?.ended_at);
  const validRecord = execution && startedAt != null && !/^(?:claimed|running|missed)$/i.test(execution.status ?? '')
    && !/fire claim lost/i.test(execution.error ?? '');
  if (validRecord) {
    const inWindow = (s) => close(sessionTime(s.started_at), startedAt) && close(sessionTime(s.ended_at), endedAt);
    const matches = ownChats.filter(inWindow);
    const ambiguous = matches.length > 1 || (!matches.length && chats.some((s) => inWindow(s) && !ownerOf(s, jobs)));
    const chat = matches.length === 1 ? matches[0] : null;
    const id = `${common.routine}:record:${startedAt}`;
    rows.push({ ...common, id, startedAt, ...(endedAt != null ? { endedAt } : {}), ...recordOutcome(execution, chat),
      ...(ambiguous ? {} : { open: { page: 'run', id: chat?.id ?? id } }) });
    // Multiple matching transcripts cannot safely be assigned to this execution.
    for (const match of matches) ownChats.splice(ownChats.indexOf(match), 1);
  }
  for (const chat of ownChats) {
    rows.push({ ...common, id: `${common.routine}:chat:${chat.id}`, startedAt: sessionTime(chat.started_at),
      endedAt: sessionTime(chat.ended_at), ...chatOutcome(chat), open: { page: 'run', id: chat.id } });
  }
  return rows;
}

export function mergeRows(saved, next) {
  let rows = [...saved];
  for (const row of next) {
    const matches = rows.filter((previous) => previous.id === row.id ||
      previous.routine === row.routine && previous.open && row.open && previous.open.id === row.open.id);
    rows = rows.filter((previous) => !matches.includes(previous));
    const previous = Object.assign({}, ...matches);
    const keepRecord = previous.id?.includes(':record:') && row.id.includes(':chat:');
    const merged = keepRecord ? { ...row, ...previous } : { ...previous, ...row };
    if (row.open?.id === row.id && previous.open?.id !== previous.id && previous.open) merged.open = previous.open;
    if (!keepRecord && !row.open) {
      delete merged.open;
      delete merged.headline;
      delete merged.from;
      delete merged.says;
    }
    if (!keepRecord && !row.why) delete merged.why;
    rows.push(merged);
  }
  return rows.sort((a, b) => b.startedAt - a.startedAt);
}
