/**
 * The words on the Gateways page: one line for each thing on a PC, and how
 * each saved PC is reached. A line is absent until its facts have been read.
 */
import { gatewayRoute, type GatewayRoute } from '@/lib/gateway/line-state';
import { providerUiState } from '@/lib/gateway/provider-state';
import type { ProviderSnapshot } from '@/lib/gateway/provider-types';

export type Section = 'models' | 'agents' | 'notifications' | 'phones' | 'checks' | 'add';

export const SECTION_TITLES: Record<Section, string> = {
  models: 'Models',
  agents: 'Agents',
  notifications: 'Notifications',
  phones: 'Phones',
  checks: 'Checks and features',
  add: 'Add a PC',
};

/** What the old tabs were called, so a link made for one still opens its page. */
const OLD_KEYS: Record<string, Section> = { providers: 'models', environments: 'agents', capabilities: 'checks' };

/** The page a `section` parameter names; null is the Gateways page itself. */
export function sectionFor(param: string | string[] | undefined): Section | null {
  const key = (Array.isArray(param) ? param[0] : param) ?? '';
  if (Object.hasOwn(SECTION_TITLES, key)) return key as Section;
  return Object.hasOwn(OLD_KEYS, key) ? OLD_KEYS[key] : null;
}

export function modelsLine(providers: ProviderSnapshot[]): string {
  const ready = providers.filter((provider) => providerUiState(provider) === 'Ready').length;
  if (!ready) return 'No model yet';
  return `${ready} provider${ready === 1 ? '' : 's'} ready`;
}

/** The Gate's own name for an agent; a bare "Claude" is the product Claude Code. */
export function agentName(agent: { label: string; adapterId?: string }): string {
  return agent.label === 'Claude' && agent.adapterId?.startsWith('claude') ? 'Claude Code' : agent.label;
}

export function agentsLine(
  environments: readonly { label: string; adapterId?: string; enabled?: boolean }[],
): string {
  const names = environments.filter((item) => item.enabled !== false).map(agentName);
  if (!names.length) return 'No agent yet';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

export function notificationsLine(row: unknown): string | undefined {
  const enabled = (row as { enabled?: unknown } | null | undefined)?.enabled;
  if (typeof enabled !== 'boolean') return undefined;
  return enabled ? 'On for this phone' : 'Off';
}

export function phonesLine(
  devices: readonly { deviceId: string; revoked: boolean }[],
  thisDevice: string | null | undefined,
): string {
  const others = devices.filter((device) => !device.revoked && device.deviceId !== thisDevice).length;
  if (!others) return 'Only this phone';
  return `This phone and ${others} other${others === 1 ? '' : 's'}`;
}

const ROUTE_WORDS: Record<GatewayRoute, string> = {
  relay: 'Through your relay',
  tailscale: 'Over Tailscale',
  wifi: 'On your Wi-Fi',
  direct: 'Direct address',
};

const ALSO_WORDS: Record<GatewayRoute, string> = {
  relay: 'through the relay',
  tailscale: 'over Tailscale',
  wifi: 'on your Wi-Fi',
  direct: 'by a direct address',
};

/** What a reachability probe said; anything but a plain no says nothing. */
type Reachability = string | undefined;

export function pcSubtitle(url: string, reachability?: Reachability): string {
  const words = ROUTE_WORDS[gatewayRoute(url)];
  return reachability === 'unreachable' ? `${words} · not reachable now` : words;
}

/** A second saved address of the PC already on the line. */
export function alsoTitle(name: string, url: string): string {
  return `Also ${name}, ${ALSO_WORDS[gatewayRoute(url)]}`;
}

export function sheetWords(url: string, reachability?: Reachability): string {
  const route = gatewayRoute(url);
  // A relay PC's address is made up by the app and means nothing to a person.
  let address = '';
  if (route !== 'relay') {
    try {
      address = `, at ${new URL(url).host}`;
    } catch {
      address = `, at ${url}`;
    }
  }
  const down = reachability === 'unreachable' ? ' Not reachable now.' : '';
  return `${ROUTE_WORDS[route]}${address}.${down}`;
}
