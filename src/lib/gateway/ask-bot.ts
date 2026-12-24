import { humanizeGatewayError } from './error-humanizer';
import { messageFromHttpErrorBody } from './http-error-body';
import { turnFromMeta, turnSettlement } from './turns';
import type { GatewayManifest } from '@/lib/portal/manifest';

export type GateFetch = (path: string, init?: RequestInit) => Promise<Response>;
export type AskResult = {
  state: 'running' | 'answered' | 'failed' | 'gone';
  text?: string;
  error?: string;
  /** It ended because someone stopped it, not because it broke. */
  cancelled?: true;
  sessionId?: string;
  finishedAt?: number;
};

export function canAskBots(manifest?: Pick<GatewayManifest, 'endpoints'> | null) {
  const routes = manifest?.endpoints;
  return !!(routes?.bots && routes.sessions && routes.turns);
}

export class AskUnconfirmed extends Error {
  constructor(readonly sessionId: string) {
    super('Waiting for the Gate to confirm this turn.');
  }
}

const post = (body: unknown): RequestInit => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

async function refusal(response: Response) {
  return new Error(messageFromHttpErrorBody(await response.text(), response.status));
}

export async function startAsk(fetchGate: GateFetch, {
  botId, title, text, turnId, freshSessions,
}: { botId: string; title: string; text: string; turnId: string; freshSessions?: boolean }) {
  // Older Hermes adapters reopen a session on a title collision, silently.
  const create = (name: string) => fetchGate('/v1/sessions', post({ bot: botId, title: name, fresh: true }));
  let session = await create(freshSessions ? title : `${title} · ${turnId}`);
  if (!session.ok) {
    const error = await refusal(session);
    if (!/title.*(already|in use|taken)/i.test(error.message)) throw error;
    session = await create(`${title} · ${new Date().toISOString()} · ${turnId.slice(-6)}`);
    if (!session.ok) throw await refusal(session);
  }
  const sessionId: unknown = (await session.json())?.id;
  if (typeof sessionId !== 'string' || !sessionId) throw new Error('Could not open a new Bot chat.');

  const controller = new AbortController();
  const body = post({ bot: botId, sessionId, stream: true, messages: [{ role: 'user', content: text }] });
  try {
    const response = await fetchGate('/v1/chat/completions', {
      ...body, headers: { ...body.headers, 'X-Versutus-Turn-Id': turnId }, signal: controller.signal,
    }).catch(() => null);
    if (!response || response.status >= 500 || response.status === 408) {
      const turn = await readAsk(fetchGate, turnId).catch(() => null);
      if (!turn || turn.state === 'gone') throw new AskUnconfirmed(sessionId);
      return { turnId, sessionId: turn.sessionId ?? sessionId, outcome: turn };
    }
    if (!response.ok) throw await refusal(response);
    return { turnId, sessionId: response.headers?.get('X-Versutus-Session-Id') || sessionId };
  } finally {
    // Only detach the subscriber. The journal owns the running turn.
    controller.abort();
  }
}

export async function readAsk(fetchGate: GateFetch, turnId: string): Promise<AskResult> {
  const response = await fetchGate('/v1/turns/' + encodeURIComponent(turnId));
  if (response.status === 404) return { state: 'gone' };
  if (!response.ok) throw await refusal(response);
  const turn = turnFromMeta(await response.json());
  if (!turn || turn.turnId !== turnId) throw new Error('The Gate did not return this turn.');
  const meta = { sessionId: turn.sessionId, finishedAt: turn.finishedAt ?? undefined };
  const end = turnSettlement(turn);
  switch (end.kind) {
    case 'running': return { ...meta, state: 'running' };
    case 'done': return { ...meta, state: 'answered', text: turn.text ?? '' };
    case 'failed': return { ...meta, state: 'failed', error: humanizeGatewayError(new Error(end.message)).cause };
    case 'interrupted': return { ...meta, state: 'failed', error: end.copy };
    case 'cancelled': return { ...meta, state: 'failed', error: 'Cancelled', cancelled: true };
    default: throw new Error('Unknown Bot turn status.');
  }
}

export async function cancelAsk(fetchGate: GateFetch, turnId: string) {
  const response = await fetchGate('/v1/chat/cancel', post({ turnId }));
  if (!response.ok) throw await refusal(response);
}
