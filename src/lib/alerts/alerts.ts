import { parseBrief } from '@/lib/brief/brief';
import { botRuntimeFamily, type PublicBot } from '@/lib/gateway/bots';

/** `at` is minutes past midnight on the phone's clock. */
export type BriefChoice = { on: boolean; at: number };
/** `brief` is absent on a Gate that cannot write one. */
export type AlertSettings = { hermes: boolean; failed: boolean; missed: boolean; finished: string[]; autoStart: boolean; brief?: BriefChoice };
export type HermesNow = { id: string; label: string; state: 'up' | 'starting' | 'down'; since?: number; due: number; wontStart: boolean };
/** `unreadable`: the PC cannot read its alert file, so no check is running. */
export type PcNow = { hermes: HermesNow[]; missed: ReadonlyMap<string, number>; unreadable?: boolean };
export type NoticeSwitches = Pick<AlertSettings, 'hermes' | 'failed' | 'missed'>;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function parseAlertSettings(value: unknown): AlertSettings {
  const row = record(value);
  const brief = record(row.brief);
  const at = brief.at;
  return {
    ...(typeof brief.on === 'boolean' && typeof at === 'number' && Number.isInteger(at) && at >= 0 && at < 24 * 60
      ? { brief: { on: brief.on, at } } : {}),
    hermes: row.hermes !== false,
    failed: row.failed !== false,
    missed: row.missed !== false,
    finished: Array.isArray(row.finished) ? row.finished.filter((key): key is string => typeof key === 'string') : [],
    autoStart: row.autoStart === true,
  };
}

export function parsePcNow(value: unknown): PcNow {
  const raw = record(value);
  const hermes: HermesNow[] = [];
  const missed = new Map<string, number>();
  for (const value of Array.isArray(raw.hermes) ? raw.hermes : []) {
    const row = record(value);
    if (typeof row.id !== 'string' || typeof row.label !== 'string' ||
      (row.state !== 'up' && row.state !== 'starting' && row.state !== 'down')) continue;
    hermes.push({
      id: row.id, label: row.label, state: row.state,
      ...(typeof row.since === 'number' && Number.isFinite(row.since) ? { since: row.since } : {}),
      due: typeof row.due === 'number' && Number.isFinite(row.due) ? Math.max(0, row.due) : 0,
      wontStart: row.wontStart === true,
    });
  }
  for (const value of Array.isArray(raw.missed) ? raw.missed : []) {
    const row = record(value);
    if (typeof row.key === 'string' && typeof row.due === 'number' && Number.isFinite(row.due)) missed.set(row.key, row.due);
  }
  return { hermes, missed, ...(raw.unreadable === true ? { unreadable: true } : {}) };
}

export function hermesForBot(now: PcNow | null, bot: PublicBot): HermesNow | undefined {
  if (!now || botRuntimeFamily(bot.runtime) !== 'hermes') return undefined;
  return bot.backendId ? now.hermes.find((row) => row.id === bot.backendId)
    : now.hermes.length === 1 ? now.hermes[0] : undefined;
}

export function createAlertClient(transport: { request(method: string, path: string, body?: unknown): Promise<unknown> }, deviceId?: string | null) {
  const query = deviceId ? `?deviceId=${encodeURIComponent(deviceId)}` : '';
  return {
    async readPcNow() { return parsePcNow(await transport.request('GET', '/v1/alerts/now')); },
    async readAlertSettings() { return parseAlertSettings(await transport.request('GET', `/v1/alerts${query}`)); },
    async saveAlertSettings(next: NoticeSwitches) {
      return parseAlertSettings(await transport.request('PUT', `/v1/alerts${query}`, {
        hermes: next.hermes, failed: next.failed, missed: next.missed,
      }));
    },
    async setAlertFinished(key: string, on: boolean) {
      return parseAlertSettings(await transport.request('PUT', `/v1/alerts/finished${query}`, { key, on }));
    },
    async setAlertAutoStart(on: boolean) {
      const raw = record(await transport.request('PUT', '/v1/alerts/auto-start', { on }));
      return raw.autoStart === true;
    },
    async saveBrief(next: BriefChoice) {
      return parseAlertSettings(await transport.request('PUT', `/v1/alerts/brief${query}`, { on: next.on, at: next.at }));
    },
    async readBrief(timezone: string) {
      const params = [deviceId ? `deviceId=${encodeURIComponent(deviceId)}` : '', timezone ? `tz=${encodeURIComponent(timezone)}` : ''].filter(Boolean);
      return parseBrief(await transport.request('GET', `/v1/brief${params.length ? `?${params.join('&')}` : ''}`));
    },
    async startHermes(id: string) { await transport.request('POST', '/v1/alerts/start', { id }); },
  };
}

export type AlertClient = ReturnType<typeof createAlertClient>;
