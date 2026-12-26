import { allowedForBot } from '../push-notifier.mjs';
import { dueBetween } from './routines.mjs';

const RETAIN_MS = 35 * 24 * 60 * 60 * 1000;

export function openNotices(state) {
  const notices = [];
  for (const [env, hermes] of Object.entries(state.hermes)) {
    if (hermes.stopped) notices.push({ id: `stopped:${env}:${hermes.lastUpAt}`, kind: 'stopped', at: hermes.lastUpAt, still: true });
    if (hermes.backAt != null && hermes.downFrom == null) notices.push({
      id: `back:${env}:${hermes.backAt}`, kind: 'back', at: hermes.backAt, still: false,
      stoppedId: `stopped:${env}:${hermes.wasDownFrom}`, from: hermes.wasDownFrom,
      due: hermes.backDue ?? dueBetween(state.routines, env, hermes.wasDownFrom, hermes.backAt),
    });
    if (hermes.wontStart) {
      const at = hermes.tries.at(-1);
      notices.push({ id: `wontstart:${env}:${at}`, kind: 'wontstart', at, still: true });
    }
  }
  for (const [key, routine] of Object.entries(state.routines)) {
    for (const [kind, at] of [['failed', routine.failedAt], ['missed', routine.missedDue], ['finished', routine.finishedAt]]) {
      if (at == null) continue;
      notices.push({ id: `${kind}:${key}:${at}`, kind, key, botId: routine.botId, name: routine.name, at, still: kind !== 'finished' });
    }
  }
  return notices;
}

function silent(phone, id, now) {
  // Negative stamps record silence (a baseline or a disabled choice).
  // A recovery may only follow a stopped notice the phone actually heard.
  if (!Object.hasOwn(phone.told, id)) phone.told[id] = -Math.max(1, now);
}

export function suppressNotices(state, phone, now, predicate = () => true) {
  const current = openNotices(state);
  for (const notice of [...current, ...owedFinishes(phone, current)]) {
    if (predicate(notice)) silent(phone, notice.id, now);
  }
}

export function phoneFor(state, id, now) {
  if (!Object.hasOwn(state.phones, id)) {
    const phone = { hermes: true, failed: true, missed: true, finished: [], told: {}, held: [] };
    suppressNotices(state, phone, now);
    Object.defineProperty(state.phones, id, { value: phone, enumerable: true, writable: true, configurable: true });
  }
  return state.phones[id];
}

function enabled(phone, notice) {
  if (notice.kind === 'finished') return phone.finished.includes(notice.key);
  if (notice.key) return phone[notice.kind] === true;
  if (notice.kind === 'back' && !(phone.told[notice.stoppedId] > 0)) return false;
  return phone.hermes;
}

function timeAt(at, timezone) {
  const options = { hour: 'numeric', minute: '2-digit' };
  try { return new Intl.DateTimeFormat('en-US', { ...options, timeZone: timezone }).format(at); }
  catch { return new Intl.DateTimeFormat('en-US', options).format(at); }
}

function botName(id) {
  return id ? id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()) : '';
}

export function wordsFor(notices, { timezone }) {
  const first = notices[0];
  const count = notices.length;
  const hermes = { kind: 'hermes' };
  if (first.kind === 'stopped') return {
    title: 'Hermes stopped',
    text: `No answer since ${timeAt(first.at, timezone)}. ${count > 1 ? `${count - 1} routine${count === 2 ? ' needs' : 's need'} a look too.` : 'Its routines wait until it is back.'}`,
    open: hermes,
  };
  if (first.kind === 'back') {
    const minutes = Math.round((first.at - first.from) / 60_000);
    const due = first.due === 0 ? 'No routines were due.' : first.due === 1
      ? 'One routine was due in that time.' : `${first.due} routines were due in that time.`;
    return { title: 'Hermes is back', text: `It was down for ${minutes} minute${minutes === 1 ? '' : 's'}. ${due}`, open: hermes };
  }
  if (first.kind === 'wontstart') return {
    title: 'Hermes won’t start', text: 'Tried 3 times in an hour. Open Versutus to try again.', open: hermes,
  };
  if (count > 1) {
    const word = notices.every((notice) => notice.kind === 'failed') ? 'failed'
      : notices.every((notice) => notice.kind === 'missed') ? 'haven’t run' : 'need a look';
    return { title: `${count} routines ${word}`, text: 'Tap to see them.', open: { kind: 'routines' } };
  }
  const open = { kind: 'routine-alert', routine: first.key };
  if (first.kind === 'missed') return {
    title: `${first.name} hasn’t run`, text: `It was due at ${timeAt(first.at, timezone)}.`, open,
  };
  const bot = botName(first.botId);
  return {
    title: `${first.name} ${first.kind}`,
    text: `${bot ? bot + '. ' : ''}Tap to see ${first.kind === 'failed' ? 'why' : 'the result'}.`, open,
  };
}

function owedFinishes(phone, current) {
  return Object.values(phone.owed ?? {}).filter((notice) => !current.some((item) => item.id === notice.id));
}

export async function tellPhone(state, phoneId, row, { notify, now }) {
  const phone = phoneFor(state, phoneId, now);
  const current = openNotices(state);
  const notices = [...current, ...owedFinishes(phone, current)];
  const open = new Set(notices.filter((notice) => notice.still).map((notice) => notice.id));
  for (const notice of notices) {
    if (notice.kind === 'back' && !Object.hasOwn(phone.told, notice.id)) open.add(notice.stoppedId);
  }
  for (const [id, at] of Object.entries(phone.told)) {
    if (now - Math.abs(at) > RETAIN_MS && !open.has(id)) delete phone.told[id];
  }
  const pending = notices.filter((notice) => {
    if (Object.hasOwn(phone.told, notice.id)) return false;
    if (!notice.still && now - notice.at > RETAIN_MS) return false;
    if (row?.enabled !== true || !enabled(phone, notice) || !allowedForBot(row, notice.botId)) {
      silent(phone, notice.id, now);
      return false;
    }
    return true;
  });
  const wasHeld = new Set(phone.held);
  for (const id of wasHeld) {
    if (!notices.some((notice) => notice.id === id)) silent(phone, id, now);
  }
  phone.held = pending.filter((notice) => wasHeld.has(notice.id)).map((notice) => notice.id);

  const owed = phone.owed ?? {};
  async function speak(group) {
    // A selected finish is still owed if another run supersedes it, or the
    // routine is removed before the send succeeds.
    for (const notice of group) {
      if (notice.kind === 'finished') owed[notice.id] = notice;
    }
    const noticeId = group.length === 1 ? group[0].id : JSON.stringify(group.map((notice) => notice.id).sort());
    let result;
    try {
      result = await notify({ trigger: 'alert', deviceId: phoneId, noticeId, ...wordsFor(group, { timezone: row.timezone, now }) });
    } catch { return; }
    if (result?.held === 'quiet') {
      phone.held = [...new Set([...phone.held, ...group.map((notice) => notice.id)])];
    } else if (result?.ok && result.sent > 0) {
      for (const notice of group) phone.told[notice.id] = Math.max(1, now);
      phone.held = phone.held.filter((id) => !group.some((notice) => notice.id === id));
    }
  }

  let routines = pending.filter((notice) => notice.key);
  for (const notice of pending.filter((notice) => !notice.key)) {
    if (notice.kind === 'stopped' && wasHeld.has(notice.id) && routines.some((routine) => wasHeld.has(routine.id))) {
      await speak([notice, ...routines]);
      routines = [];
    } else await speak([notice]);
  }
  if (routines.length > 2 || (routines.length > 1 && routines.some((notice) => wasHeld.has(notice.id)))) {
    await speak(routines);
  } else {
    for (const notice of routines) await speak([notice]);
  }
  for (const [id, notice] of Object.entries(owed)) {
    if (Object.hasOwn(phone.told, id) || now - notice.at > RETAIN_MS) delete owed[id];
  }
  if (Object.keys(owed).length) phone.owed = owed;
  else delete phone.owed;
}
