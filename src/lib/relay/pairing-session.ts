import { connectToken } from '@/lib/gateway/connect-token';
import { PC_ABSENT_MS, RELAY_REACH_MS } from '@/lib/gateway/line-state';
import { loadActiveGatewayId, loadGateways } from '@/lib/gateway/storage';
import type { GatewayProfile } from '@/lib/gateway/types';
import { requestGatewayAccess } from '@/lib/portal/access';
import { identifyGateway } from '@/lib/portal/identify';
import { loadAppSettings } from '@/lib/settings/app-settings';

import type { RelayClient, RelaySnapshot } from './connection';
import type { PairingSnapshot, PairingStep } from './pairing-flow';
import {
  beginRelayPairing,
  forgetRelayGate,
  isRelayUrl,
  relayGateKeyOf,
  relayRoomUrl,
  type RelayLink,
} from './registry';

/**
 * One pairing per scanned link. It runs by itself, so the screen coming down
 * (the app lock, the link opened again) neither restarts nor drops it; only
 * Cancel and an ending do.
 *
 * Nothing here may log the link: it carries the pairing secret.
 */

/** A Gate too old to say how pairing ended: how long its code is waited on. */
const CODE_MS = 5 * 60_000;
/** ...and how long the PC may be gone from the room after it was there. */
const PC_LEFT_MS = 10_000;

export type PairingApi = {
  addGateway: (input: {
    name: string;
    url: string;
    kind?: GatewayProfile['kind'];
    token?: string;
    discoverySource?: GatewayProfile['discoverySource'];
    hostName?: string;
    gateId?: string;
  }) => Promise<GatewayProfile>;
  replaceGatewayRoute: (
    id: string,
    route: Pick<GatewayProfile, 'url' | 'token' | 'kind' | 'hostName' | 'gateId'>,
  ) => Promise<GatewayProfile>;
  connectGateway: (gateway: GatewayProfile) => Promise<void>;
};

export type PairingState = {
  snapshot: PairingSnapshot;
  step: PairingStep;
  error: string | null;
  /** An old Gate went silent. */
  stopped: boolean;
  /** The relay socket has not opened in time. */
  unreachable: boolean;
  /** The PC is being saved: too late to cancel. */
  saving: boolean;
  gateway: GatewayProfile | null;
};

export type PairingSession = {
  getState: () => PairingState;
  subscribe: (listener: () => void) => () => void;
  /** Forgets this pairing's key. Does nothing once the PC is being saved. */
  cancel: () => void;
  /** "Try again": dial the relay now. */
  retry: () => void;
};

const sessions = new Map<string, PairingSession>();
let provider: PairingApi | null = null;

/** The provider as it is now: a session outlives the renders that made it. */
export function setPairingApi(api: PairingApi): void {
  provider = api;
}

function api(): PairingApi {
  if (!provider) throw new Error('Versutus isn’t ready to save this PC.');
  return provider;
}

export function resetPairingSessionsForTests(): void {
  sessions.clear();
}

export function openPairing(link: RelayLink): PairingSession {
  const key = `${link.gatePublicKey}:${link.pairingId}`;
  let session = sessions.get(key);
  if (!session) {
    session = start(link, () => sessions.delete(key));
    sessions.set(key, session);
  }
  return session;
}

/**
 * The relay entry for the PC that holds this key, which the handshake has just
 * proven. A `gateId` is only a claim, so it replaces nothing. Of several: the
 * active one, else the one last connected to, else the newest.
 */
async function savedForKey(gatePublicKey: string): Promise<GatewayProfile | undefined> {
  const relayed = (await loadGateways()).filter((item) => !item.parentId && isRelayUrl(item.url));
  const keys = await Promise.all(relayed.map((item) => relayGateKeyOf(item.url).catch(() => null)));
  const matches = relayed.filter((_item, index) => keys[index] === gatePublicKey);
  if (matches.length < 2) return matches[0];
  const [activeId, settings] = await Promise.all([loadActiveGatewayId(), loadAppSettings()]);
  return (
    matches.find((item) => item.id === activeId) ??
    matches.find((item) => item.url === settings.lastSuccessfulUrl) ??
    matches.reduce((newest, item) => (item.createdAt > newest.createdAt ? item : newest))
  );
}

function start(link: RelayLink, drop: () => void): PairingSession {
  let state: PairingState = {
    snapshot: { state: 'connecting', code: null },
    step: 'channel',
    error: null,
    stopped: false,
    unreachable: false,
    saving: false,
    gateway: null,
  };
  const listeners = new Set<() => void>();
  let client: RelayClient | null = null;
  let baseUrl: string | null = null;
  let unsubscribe: (() => void) | null = null;
  let over = false;
  let finishing = false;
  /** The write of the PC, once it has started. */
  let written: Promise<unknown> | null = null;
  /** The PC has been in the room. */
  let met = false;
  let held: RelaySnapshot | null = null;
  const timers: Partial<Record<'code' | 'left' | 'reach' | 'hold', ReturnType<typeof setTimeout>>> = {};

  const set = (patch: Partial<PairingState>) => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const clear = (name: keyof typeof timers) => {
    clearTimeout(timers[name]);
    delete timers[name];
  };
  const after = (name: keyof typeof timers, ms: number, run: () => void) => {
    if (timers[name] === undefined) timers[name] = setTimeout(run, ms);
  };
  const stopWatching = () => {
    clear('code');
    clear('left');
    clear('reach');
    clear('hold');
    unsubscribe?.();
    unsubscribe = null;
  };
  /** No further: forget the key, so any earlier connection is as it was. */
  const end = () => {
    if (over) return;
    over = true;
    stopWatching();
    drop();
    client?.close();
    const url = baseUrl;
    if (!url) return;
    const forget = () => forgetRelayGate(url).catch(() => undefined);
    if (!written) {
      void forget();
      return;
    }
    // The PC is being saved: once it is, the saved entry needs this key.
    void written
      .catch(() => undefined)
      .then(async () => {
        if (!(await loadGateways()).some((item) => item.url === url)) await forget();
      })
      .catch(() => undefined);
  };
  const fail = (error: string) => {
    if (over) return;
    set({ error, saving: false });
    end();
  };

  const publish = (next: RelaySnapshot) => {
    clear('hold');
    held = null;
    set({
      snapshot: { state: next.state, code: next.code, ...(next.ended ? { ended: next.ended } : {}) },
      ...(next.state === 'connecting' ? {} : { unreachable: false }),
    });
  };

  const heard = (next: RelaySnapshot) => {
    if (over) return;
    const { state: now } = next;
    if (next.ended || now === 'refused') {
      publish(next);
      end();
      return;
    }
    if (now === 'handshaking' || now === 'confirm' || now === 'ready') met = true;
    if (now === 'confirm') {
      after('code', CODE_MS, () => {
        set({ stopped: true });
        end();
      });
    }
    if (now === 'waiting' && met) {
      after('left', PC_LEFT_MS, () => {
        set({ stopped: true });
        end();
      });
    } else clear('left');
    if (now === 'connecting') {
      after('reach', Math.max(0, next.sinceMs + RELAY_REACH_MS - Date.now()), () => set({ unreachable: true }));
    } else clear('reach');
    if (now === 'ready') clear('code');

    // A short drop changes nothing on screen: the code stays for three seconds.
    if (state.snapshot.state === 'confirm' && (now === 'waiting' || now === 'connecting' || now === 'handshaking')) {
      held = next;
      after('hold', PC_ABSENT_MS, () => held && publish(held));
    } else publish(next);

    if (now === 'ready' && !finishing) {
      finishing = true;
      void finish();
    }
  };

  // Paired is paired: a connect that fails now is said beside it.
  const connect = (gateway: GatewayProfile) =>
    api()
      .connectGateway(gateway)
      .catch((cause) => set({ error: cause instanceof Error ? cause.message : String(cause) }));

  async function finish() {
    const url = baseUrl as string;
    set({ step: 'access' });
    try {
      const identity = await identifyGateway({ baseUrl: url });
      if (over) return;
      const result = await requestGatewayAccess({ baseUrl: url, identity, code: link.pairingCode });
      if (over) return;
      if (result.status === 'pending-approval') {
        fail(result.hint ?? 'Approve this phone on the PC’s pairing page, then scan the code again.');
        return;
      }
      if (result.status !== 'granted') {
        fail('reason' in result && result.reason ? result.reason : 'Your PC did not grant this phone access.');
        return;
      }
      set({ saving: true });
      const told = client?.identity ?? {};
      const who = {
        ...(told.host ? { hostName: told.host } : {}),
        ...(told.gateId ? { gateId: told.gateId } : {}),
      };
      const route = { url, kind: identity.kind, token: connectToken(result.token, ''), ...who };
      const same = await savedForKey(link.gatePublicKey);
      const write = same
        ? api().replaceGatewayRoute(same.id, route)
        : api().addGateway({
            ...route,
            name: told.host ? told.host.charAt(0).toUpperCase() + told.host.slice(1) : 'Home PC',
            discoverySource: 'relay',
          });
      written = write;
      const gateway = await write;
      over = true;
      stopWatching();
      drop();
      set({ step: 'done', gateway, saving: false });
      await connect(gateway);
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : String(cause));
    }
  }

  void (async () => {
    try {
      const url = relayRoomUrl(link);
      const known = (await loadGateways()).find((item) => !item.parentId && item.url === url && item.token);
      if (over) return;
      if (known) {
        // Already paired by this very link: a new key would break it.
        over = true;
        drop();
        set({ step: 'done', gateway: known, snapshot: { state: 'ready', code: null } });
        await connect(known);
        return;
      }
      const begun = await beginRelayPairing(link, 'Versutus phone');
      baseUrl = begun.baseUrl;
      client = begun.client;
      if (over) {
        // Cancelled while the key was being made.
        client.close();
        void forgetRelayGate(baseUrl).catch(() => undefined);
        return;
      }
      unsubscribe = client.subscribe(heard);
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : String(cause));
    }
  })();

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    cancel() {
      if (state.saving || over) return;
      end();
      // Another screen on this same pairing stays behind the one leaving.
      if (listeners.size > 1) set({ stopped: true });
    },
    retry: () => client?.retryNow(),
  };
}
