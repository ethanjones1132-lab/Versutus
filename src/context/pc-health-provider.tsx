import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useGateway } from '@/context/gateway-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { hermesForBot, type AlertClient, type AlertSettings, type HermesNow, type PcNow } from '@/lib/alerts/alerts';
import type { PublicBot } from '@/lib/gateway/bots';

type Health = {
  now: PcNow | null;
  settings: AlertSettings | null;
  error?: string;
  startError?: string;
  saving: boolean;
  hermesFor(bot: PublicBot): HermesNow | undefined;
  startHermes(id: string): Promise<void>;
  save(next: Partial<AlertSettings>): Promise<void>;
  setFinished(key: string, on: boolean): Promise<void>;
};

type Reading = Pick<Health, 'now' | 'settings' | 'error' | 'startError' | 'saving'>;
const EMPTY: Reading = { now: null, settings: null, saving: false };
const noop = async () => {};
const FALLBACK: Health = { ...EMPTY, hermesFor: () => undefined, startHermes: noop, save: noop, setFinished: noop };
const Context = createContext<{ value: Health; watch: () => () => void } | null>(null);

export function usePcHealth(active = true): Health {
  const context = useContext(Context);
  const watch = context?.watch;
  useEffect(() => active ? watch?.() : undefined, [active, watch]);
  return context?.value ?? FALLBACK;
}

type Identity = { id: string | undefined; client: Partial<AlertClient> | undefined };
type Connection = {
  identity: Identity;
  client: Partial<AlertClient>;
  reading: Reading;
  inFlight: boolean;
  starting: boolean;
  readAfter: number;
  revision: number;
  settingsRevision: number;
  settingsAt: number;
  alive: boolean;
};

/** How long before a Gate without these routes is asked again. */
const OLD_GATE_WAIT = 60_000;

function refused(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function missing(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 404;
}

export function PcHealthProvider({ children }: { children: ReactNode }) {
  const { activeGateway, status, pcAlerts } = useGateway();
  const id = status === 'connected' ? activeGateway?.id : undefined;
  const foreground = useAppForeground();
  const [watchers, setWatchers] = useState(0);
  const watch = useCallback(() => {
    setWatchers((count) => count + 1);
    return () => setWatchers((count) => count - 1);
  }, []);
  const current = useRef<Connection | null>(null);
  const [identity, setIdentity] = useState<Identity>({ id, client: pcAlerts });
  if (identity.id !== id || identity.client !== pcAlerts) setIdentity({ id, client: pcAlerts });
  const [held, setHeld] = useState<{ identity: Identity; reading: Reading }>();

  const publish = useCallback((connection: Connection, patch: Partial<Reading>) => {
    if (!connection.alive || current.current !== connection) return;
    connection.reading = { ...connection.reading, ...patch };
    setHeld({ identity: connection.identity, reading: connection.reading });
  }, []);

  useEffect(() => {
    if (!identity.id || !identity.client?.readPcNow) return undefined;
    const connection: Connection = {
      identity, client: identity.client, reading: EMPTY, inFlight: false,
      starting: false, readAfter: 0, revision: 0, settingsRevision: 0, settingsAt: 0, alive: true,
    };
    current.current = connection;
    return () => {
      connection.alive = false;
      current.current = null;
    };
  }, [identity]);

  const read = useCallback(async (connection: Connection) => {
    if (!connection.alive || connection.inFlight || connection.starting || Date.now() < connection.readAfter) return;
    connection.inFlight = true;
    const revision = connection.revision;
    try {
      const now = await connection.client.readPcNow!();
      if (!connection.alive || revision !== connection.revision) return;
      const failed = connection.reading.now?.hermes.some(h => h.state === 'starting' && now.hermes.find(n => n.id === h.id)?.state === 'down');
      publish(connection, { now, ...(now.unreadable ? { settings: null } : {}), ...(failed ? { startError: 'Hermes couldn’t start. Try again.' } : now.hermes.every(h => h.state === 'up') ? { startError: undefined } : {}) });
      if (!now.unreadable && !connection.reading.saving && connection.client.readAlertSettings &&
        (!connection.reading.settings || Date.now() - connection.settingsAt >= 20000)) {
        const settingsRevision = connection.settingsRevision;
        const settings = await connection.client.readAlertSettings();
        if (connection.settingsRevision === settingsRevision) {
          connection.settingsAt = Date.now();
          publish(connection, { settings });
        }
      }
    } catch (error) {
      if (missing(error)) {
        // An older Gate. It can be updated while this app is open.
        connection.readAfter = Date.now() + OLD_GATE_WAIT;
        publish(connection, { ...EMPTY, error: undefined, startError: undefined });
      }
    } finally {
      connection.inFlight = false;
    }
  }, [publish]);

  const reading = id && identity.id === id && identity.client === pcAlerts && held?.identity === identity ? held.reading : EMPTY;
  const starting = reading.now?.hermes.some(h => h.state === 'starting') ?? false;
  const watching = watchers > 0;

  useEffect(() => {
    const connection = current.current;
    if (!connection || !foreground || !watching) return undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      if (!connection || stopped) return;
      await read(connection);
      if (!stopped) {
        timer = setTimeout(poll, connection.reading.now?.hermes.some(h => h.state === 'starting') ? 3000 : 20000);
      }
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [identity, foreground, watching, read, starting]);

  const change = useCallback(async (update: (previous: AlertSettings) => AlertSettings, work: (owner: Connection, next: AlertSettings) => Promise<AlertSettings>) => {
    const owner = current.current;
    if (!owner || owner.identity !== identity || !owner.alive || owner.reading.saving || !owner.reading.settings) return;
    const previous = owner.reading.settings;
    const next = update(previous);
    owner.settingsRevision += 1;
    publish(owner, { settings: next, saving: true, error: undefined });
    try {
      const settings = await work(owner, next);
      owner.settingsAt = Date.now();
      publish(owner, { settings, saving: false });
    } catch (error) {
      publish(owner, { settings: previous, saving: false, error: refused(error) });
    }
  }, [identity, publish]);

  const save = useCallback(async (next: Partial<AlertSettings>) => {
    await change(previous => ({ ...previous, ...next }), async (owner, updated) => {
      if (next.autoStart !== undefined) {
        const autoStart = await owner.client.setAlertAutoStart!(next.autoStart);
        if (!autoStart && owner.reading.now) {
          const now = owner.reading.now;
          owner.revision += 1;
          owner.readAfter = Date.now() + 2500;
          publish(owner, { now: { ...now, hermes: now.hermes.map(h => ({ ...h, wontStart: false })) } });
        }
        return { ...updated, autoStart };
      }
      if (next.brief) return owner.client.saveBrief!(next.brief);
      return owner.client.saveAlertSettings!(updated);
    });
  }, [change, publish]);

  const setFinished = useCallback(async (key: string, on: boolean) => {
    await change(previous => ({
      ...previous,
      finished: on ? [...new Set([...previous.finished, key])] : previous.finished.filter(item => item !== key),
    }), owner => owner.client.setAlertFinished!(key, on));
  }, [change]);

  const startHermes = useCallback(async (hermesId: string) => {
    const owner = current.current;
    const before = owner?.reading.now;
    if (!owner || owner.identity !== identity || !before || owner.starting || !owner.client.startHermes ||
      before.hermes.find(h => h.id === hermesId)?.state !== 'down') return;
    owner.revision += 1;
    owner.starting = true;
    owner.readAfter = Infinity;
    publish(owner, { now: { ...before, hermes: before.hermes.map(h => h.id === hermesId ? { ...h, state: 'starting', wontStart: false } : h) }, startError: undefined });
    try {
      await owner.client.startHermes(hermesId);
    } catch (error) {
      publish(owner, { now: before, startError: refused(error) });
    } finally {
      owner.starting = false;
      owner.readAfter = Date.now() + 2500;
    }
  }, [identity, publish]);

  const hermesFor = useCallback((bot: PublicBot) => hermesForBot(reading.now, bot), [reading.now]);
  const context = useMemo(() => ({
    value: { ...reading, hermesFor, startHermes, save, setFinished },
    watch,
  }), [reading, hermesFor, startHermes, save, setFinished, watch]);
  return <Context.Provider value={context}>{children}</Context.Provider>;
}
