import { routineKey, runFailed } from '../alerts/routines.mjs';
import { jobIdFromTitle, parseCronSessionId, parseRoutineOwner } from '../cron-view.mjs';
import { reasonFor } from './reasons.mjs';

const MATCH_MS = 5000;
const NUMERIC = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const recordTime = (value) => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.round(value < 1e12 ? value * 1000 : value) : null;
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (NUMERIC.test(trimmed)) {
    const number = Number(trimmed);
    return Number.isFinite(number) ? Math.round(number < 1e12 ? number * 1000 : number) : null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const sessionTime = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (NUMERIC.test(trimmed)) {
    const number = Number(trimmed);
    return Number.isFinite(number) ? Math.round(number < 1e12 ? number * 1000 : number) : null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
/**
 * A run's chat happens inside its record. It can open long after the record
 * starts (a lock, a slow model) and end long before it (a delivery that fails),
 * so only running over either end, by more than the clocks differ, rules it out.
 */
const inside = (chatStart, chatEnd, start, end) => chatStart != null && chatEnd != null && start != null && end != null
  && chatStart >= start - MATCH_MS && chatStart <= end + MATCH_MS && chatEnd <= end + MATCH_MS;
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
    const inWindow = (s) => inside(sessionTime(s.started_at), sessionTime(s.ended_at), startedAt, endedAt);
    const matches = ownChats.filter(inWindow);
    const ambiguous = matches.length > 1 || (!matches.length && chats.some((s) => inWindow(s) && !ownerOf(s, jobs)));
    const chat = matches.length === 1 ? matches[0] : null;
    const id = `${common.routine}:record:${startedAt}`;
    rows.push({ ...common, id, startedAt, ...(endedAt != null ? { endedAt } : {}), ...recordOutcome(execution, chat),
      ...(ambiguous ? {} : { open: { page: 'own', id: chat?.id ?? id } }) });
    // Multiple matching transcripts cannot safely be assigned to this execution.
    for (const match of matches) ownChats.splice(ownChats.indexOf(match), 1);
  }
  for (const chat of ownChats) {
    rows.push({ ...common, id: `${common.routine}:chat:${chat.id}`, startedAt: sessionTime(chat.started_at),
      endedAt: sessionTime(chat.ended_at), ...chatOutcome(chat), open: { page: 'own', id: chat.id } });
  }
  return rows;
}

const isRecord = (row) => typeof row?.id === 'string' && row.id.includes(':record:');
const isChat = (row) => typeof row?.id === 'string' && row.id.includes(':chat:');
const hasWindows = (row) => Number.isFinite(row?.startedAt) && Number.isFinite(row?.endedAt);
const withinWindows = (record, chat) => hasWindows(record) && hasWindows(chat)
  && inside(chat.startedAt, chat.endedAt, record.startedAt, record.endedAt);
const chatTarget = (row) => row?.open && row.open.id !== row.id ? row.open : null;

function applySame(previous, row) {
  const merged = { ...previous, ...row };
  if (!Object.hasOwn(row, 'why') || row.why == null) delete merged.why;
  const hasOpen = Object.hasOwn(row, 'open') && row.open != null;
  if (!hasOpen && (isRecord(row) || isChat(row))) {
    delete merged.open;
    delete merged.headline;
    delete merged.from;
    delete merged.says;
  } else if (isRecord(row)) {
    const before = previous.open;
    const after = row.open;
    if (after && after.id === row.id && before && before.id !== previous.id) {
      merged.open = before;
    } else if (after && before && before.id !== previous.id && after.id !== before.id) {
      delete merged.headline;
      delete merged.from;
      delete merged.says;
    }
  }
  return merged;
}

function mergeRecordChat(record, chat) {
  const merged = { ...record };
  if (chat.open) merged.open = { ...chat.open };
  for (const key of ['headline', 'from', 'says']) {
    if (Object.hasOwn(chat, key) && chat[key] !== undefined) merged[key] = chat[key];
  }
  if (!Object.hasOwn(merged, 'endedAt') && chat.endedAt != null) merged.endedAt = chat.endedAt;
  return merged;
}

export function mergeRows(saved, next) {
  const byId = new Map();
  for (const row of [...saved, ...next]) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string') continue;
    byId.set(row.id, byId.has(row.id) ? applySame(byId.get(row.id), row) : { ...row });
  }
  const records = [];
  const chats = [];
  const others = [];
  for (const row of byId.values()) {
    if (isRecord(row)) records.push(row);
    else if (isChat(row)) chats.push(row);
    else others.push(row);
  }

  const chatKey = (routine, id) => `${routine}\u0000${id}`;
  const chatsByTarget = new Map();
  for (const chat of chats) {
    const target = chatTarget(chat);
    if (target) chatsByTarget.set(chatKey(chat.routine, target.id), chat);
  }
  const explicitClaims = new Map();
  for (const record of records) {
    const target = chatTarget(record);
    if (!target) continue;
    const chat = chatsByTarget.get(chatKey(record.routine, target.id));
    if (!chat || !withinWindows(record, chat)) continue;
    const list = explicitClaims.get(chat.id) ?? [];
    list.push(record);
    explicitClaims.set(chat.id, list);
  }

  const recordChat = new Map();
  const usedChats = new Set();
  for (const [chatId, claimants] of explicitClaims) {
    if (claimants.length !== 1) continue;
    recordChat.set(claimants[0].id, chatId);
    usedChats.add(chatId);
  }

  const claimed = new Set(explicitClaims.keys());
  const unresolved = records.filter((record) => {
    if (recordChat.has(record.id)) return false;
    return Boolean(record.open && record.open.id === record.id);
  });
  const openChats = chats.filter((chat) => !claimed.has(chat.id) && chatTarget(chat));
  const recordCandidates = new Map();
  const chatCandidates = new Map();
  for (const record of unresolved) {
    for (const chat of openChats) {
      if (record.routine !== chat.routine || !withinWindows(record, chat)) continue;
      if (!recordCandidates.has(record.id)) recordCandidates.set(record.id, new Set());
      if (!chatCandidates.has(chat.id)) chatCandidates.set(chat.id, new Set());
      recordCandidates.get(record.id).add(chat.id);
      chatCandidates.get(chat.id).add(record.id);
    }
  }
  for (const record of unresolved) {
    const candidates = recordCandidates.get(record.id);
    if (!candidates || candidates.size !== 1) continue;
    const [chatId] = [...candidates];
    if (usedChats.has(chatId)) continue;
    if (chatCandidates.get(chatId)?.size !== 1) continue;
    recordChat.set(record.id, chatId);
    usedChats.add(chatId);
  }

  const chatsById = new Map(chats.map((chat) => [chat.id, chat]));
  const rows = [];
  for (const record of records) {
    const chatId = recordChat.get(record.id);
    rows.push(chatId ? mergeRecordChat(record, chatsById.get(chatId)) : record);
  }
  for (const chat of chats) {
    if (!usedChats.has(chat.id)) rows.push(chat);
  }
  rows.push(...others);
  return rows.sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
