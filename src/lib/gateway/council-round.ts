import { AskUnconfirmed, cancelAsk, readAsk, startAsk, type GateFetch } from './ask-bot';
import { createMessageId } from './messages';
import type { CouncilTarget } from './council';

export type CouncilAsk = CouncilTarget & {
  turnId: string;
  state: 'running' | 'answered' | 'silent' | 'failed' | 'waiting' | 'stopped';
  sessionId?: string;
  text?: string;
  error?: string;
};
export type CouncilRound = {
  id: string;
  question: string;
  startedAt: number;
  asks: CouncilAsk[];
  summary?: CouncilAsk;
};

export const isPending = (ask: CouncilAsk) => ask.state === 'running' || ask.state === 'waiting';
const all = (r: CouncilRound) => r.summary ? [...r.asks, r.summary] : r.asks;
const makeAsk = (bot: CouncilTarget): CouncilAsk => ({
  ...bot, turnId: createMessageId('turn'), state: 'running',
});

function parse(raw: string): CouncilRound {
  const r: CouncilRound = JSON.parse(raw);
  if (!r?.id || typeof r.question !== 'string' || !Array.isArray(r.asks) ||
    r.asks.length < 2 || r.asks.length > 3 || !all(r).every(a =>
      typeof a.botId === 'string' && typeof a.label === 'string' && typeof a.turnId === 'string' &&
      (a.text == null || typeof a.text === 'string') && (a.error == null || typeof a.error === 'string') &&
      ['running','answered','silent','failed','waiting','stopped'].includes(a.state))) {
    throw new Error('Could not read the last Council.');
  }
  return r;
}

type Options = {
  scope: string;
  storage: { getItem(key: string): Promise<string | null>; setItem(key: string, raw: string): Promise<void> };
  fetch: GateFetch;
  freshSessions?: boolean;
  changed?: (round: CouncilRound) => void;
};

export function createCouncil(options: Options) {
  const { scope, storage, fetch, changed } = options;
  const key = 'versutus:council-round:' + scope;
  let round: CouncilRound | null = null;
  let ready = false;
  let writes = Promise.resolve();
  const busy = new Set<string>();
  function save(value: CouncilRound) {
    round = value;
    const saved = writes.then(async () => {
      await storage.setItem(key, JSON.stringify(value));
      changed?.(value);
    });
    // The next save still runs; this one's failure is its own caller's.
    writes = saved.catch(() => undefined);
    return saved;
  }
  async function load() {
    // Asks in flight are matched by identity, so a loaded round is never read over.
    if (ready) return round;
    const raw = await storage.getItem(key);
    round = raw === null ? null : parse(raw);
    ready = true;
    return round;
  }
  function patch(ask: CouncilAsk, update: Partial<CouncilAsk>) {
    if (!round || !all(round).includes(ask)) return;
    const replace = (item: CouncilAsk) => item === ask ? { ...item, ...update } : item;
    return save({ ...round, asks: round.asks.map(replace), summary: round.summary && replace(round.summary) });
  }
  async function send(ask: CouncilAsk, text: string, title: string) {
    if (!round || !all(round).includes(ask)) return;
    busy.add(ask.turnId);
    try {
      const result = await startAsk(fetch, { ...ask, text, title, freshSessions: options.freshSessions });
      if (!round || !all(round).includes(ask)) {
        await cancelAsk(fetch, ask.turnId);
        return;
      }
      await patch(ask, { sessionId: result.sessionId });
    } catch (error) {
      await patch(ask, error instanceof AskUnconfirmed
        ? { state: 'waiting', sessionId: error.sessionId }
        : { state: 'failed', error: error instanceof Error ? error.message : 'Could not ask this Bot.' });
    } finally {
      busy.delete(ask.turnId);
    }
  }
  /** Nothing is sent that was not written down first. */
  async function prepare(value: CouncilRound, asks: CouncilAsk[]) {
    const previous = round;
    asks.forEach(ask => busy.add(ask.turnId));
    try {
      await save(value);
    } catch (error) {
      if (round === value) round = previous;
      asks.forEach(ask => busy.delete(ask.turnId));
      throw error;
    }
  }
  async function startRound(question: string, bots: CouncilTarget[]) {
    if (!ready) throw new Error('Could not read the previous Council.');
    if (round && all(round).some(isPending)) return;
    if (!question.trim() || bots.length < 2 || bots.length > 3 || new Set(bots.map(b => b.botId)).size !== bots.length) {
      throw new Error('Choose two or three Bots and enter a question.');
    }
    const asks = bots.map(makeAsk);
    await prepare({ id: createMessageId('round'), question, startedAt: Date.now(), asks }, asks);
    await Promise.all(asks.map(ask => send(ask, question, 'Council · ' + question)));
  }
  async function checkRound() {
    if (!round) return;
    await Promise.all(all(round).filter(isPending).map(async ask => {
      if (busy.has(ask.turnId)) return;
      busy.add(ask.turnId);
      try {
        const result = await readAsk(fetch, ask.turnId).catch(() => null);
        if (!result) {
          if (ask.state !== 'waiting') await patch(ask, { state: 'waiting' });
          return;
        }
        const sessionId = result.sessionId ?? ask.sessionId;
        if (result.state === 'running' && ask.state === 'running' && sessionId === ask.sessionId) return;
        await patch(ask, {
          sessionId, text: result.text,
          state: result.state === 'gone' ? 'failed' : result.state === 'answered' && !result.text?.trim() ? 'silent' : result.state,
          error: result.state === 'gone' ? 'The Gate could not find this answer.' : result.error,
        });
      } finally {
        busy.delete(ask.turnId);
      }
    }));
  }
  async function stopRound() {
    if (!round) return;
    const pending = all(round).filter(isPending);
    const stop = (ask: CouncilAsk): CouncilAsk => isPending(ask) ? { ...ask, state: 'stopped' } : ask;
    await save({ ...round, asks: round.asks.map(stop), summary: round.summary && stop(round.summary) });
    await Promise.all(pending.map(ask => cancelAsk(fetch, ask.turnId)));
  }
  async function sumUp(bot: CouncilTarget) {
    const answers = round?.asks.filter(a => a.state === 'answered') ?? [];
    if (!round || answers.length < 2) throw new Error('Two answers are needed.');
    if (round.summary && isPending(round.summary)) return;
    const summary = makeAsk(bot);
    const text = ['Sum up the answers to this question:', round.question,
      ...answers.map(a => a.label + ':\n' + a.text)].join('\n\n');
    await prepare({ ...round, summary }, [summary]);
    await send(summary, text, 'Council · Summary');
  }
  return { load, current: () => round, startRound, checkRound, stopRound, sumUp };
}
