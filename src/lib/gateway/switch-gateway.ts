/**
 * Switching PCs on purpose. The other one is asked first, so the earlier choice
 * stays chosen and connected until the new one has answered.
 */
import { CONNECTION_WORDS } from '@/lib/gateway/connection-diagnostics';
import { gatewayRoute } from '@/lib/gateway/line-state';
import type { ProbeResult } from '@/lib/gateway/probe';
import type { GatewayProfile } from '@/lib/gateway/types';
import { rewriteHttpBaseHost } from '@/lib/gateway/host-lookup';
import { relayStateOf } from '@/lib/relay/registry';

/** The other PC did not answer, in the words the line uses for it. */
export class NotAnswering extends Error {}

/** The switch that may still connect. */
let latest = 0;
/** How many have started. Closing the sheet does not count: a refusal must still go back. */
let started = 0;

/** A switch still asking the other PC does nothing when the answer comes. */
export function cancelSwitch(): void {
  latest += 1;
}

function whyNot(url: string, answer: Extract<ProbeResult, { ok: false }>): string {
  const route = gatewayRoute(url);
  if (answer.status === 401 || answer.status === 403) return CONNECTION_WORDS.refused;
  if (route === 'relay') {
    const state = relayStateOf(url);
    if (state === 'refused') return CONNECTION_WORDS.refused;
    return state === 'waiting' ? CONNECTION_WORDS.pcNotOnRelay : CONNECTION_WORDS.relayUnreachable;
  }
  return route === 'tailscale' ? CONNECTION_WORDS.tailscaleDown : CONNECTION_WORDS.directDown;
}

export async function switchGateway({
  target,
  previous,
  probe,
  connect,
}: {
  target: GatewayProfile;
  previous: GatewayProfile | null;
  probe: (url: string) => Promise<ProbeResult>;
  connect: (gateway: GatewayProfile) => Promise<void>;
}): Promise<void> {
  const run = ++latest;
  const start = ++started;
  // OpenClaw has no health route to ask.
  if (target.kind !== 'openclaw') {
    let answer = await probe(target.url);
    for (const ip of target.alternateIpv4 ?? []) {
      if (answer.ok || answer.status !== undefined) break;
      const url = rewriteHttpBaseHost(target.url, ip);
      if (url) answer = await probe(url);
    }
    if (run !== latest) return;
    // Any other HTTP answer is a PC that is there; connecting will say the rest.
    if (!answer.ok && (answer.status === undefined || answer.status === 401 || answer.status === 403)) {
      throw new NotAnswering(whyNot(target.url, answer));
    }
  }
  try {
    await connect(target);
  } catch (error) {
    if (previous && start === started) await connect(previous).catch(() => undefined);
    throw error;
  }
}
