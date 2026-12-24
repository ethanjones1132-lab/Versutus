import {
  agentsLine,
  alsoTitle,
  modelsLine,
  notificationsLine,
  pcSubtitle,
  phonesLine,
  sectionFor,
  sheetWords,
} from '@/lib/gateway/on-this-pc';
import type { ProviderSnapshot } from '@/lib/gateway/provider-types';

jest.mock('@react-native-async-storage/async-storage', () => ({}));

const provider = (ready: boolean) =>
  ({
    readiness: { state: ready ? 'ready' : 'unavailable' },
    auth: { state: ready ? 'ready' : 'missing' },
    catalog: { state: 'fresh' },
  }) as unknown as ProviderSnapshot;

test('models counts only the providers that are ready', () => {
  expect(modelsLine([provider(true), provider(true), provider(true), provider(false)])).toBe('3 providers ready');
  expect(modelsLine([provider(true)])).toBe('1 provider ready');
  expect(modelsLine([provider(false)])).toBe('No model yet');
  expect(modelsLine([])).toBe('No model yet');
});

test('agents are named, two at most before the count', () => {
  const env = (label: string, enabled = true) => ({ label, enabled });
  expect(agentsLine([env('Hermes')])).toBe('Hermes');
  expect(agentsLine([env('Hermes'), env('Codex')])).toBe('Hermes and Codex');
  expect(agentsLine([env('Hermes'), env('Codex'), env('OpenCode'), env('Claude Code')])).toBe(
    'Hermes, Codex and 2 more',
  );
  expect(agentsLine([env('Hermes'), env('Codex', false)])).toBe('Hermes');
  expect(agentsLine([])).toBe('No agent yet');
});

test('notifications say on or off', () => {
  expect(notificationsLine({ enabled: true })).toBe('On for this phone');
  expect(notificationsLine({ enabled: false })).toBe('Off');
  // A row that says nothing is not "Off".
  expect(notificationsLine({})).toBeUndefined();
  expect(notificationsLine(null)).toBeUndefined();
});

test('phones count the others, leaving out this one and the removed ones', () => {
  const device = (deviceId: string, revoked = false) => ({ deviceId, revoked });
  expect(phonesLine([device('me')], 'me')).toBe('Only this phone');
  expect(phonesLine([device('me'), device('b'), device('c', true)], 'me')).toBe('This phone and 1 other');
  expect(phonesLine([device('me'), device('b'), device('c')], 'me')).toBe('This phone and 2 others');
  // Paired with the operator's own key: this phone is not in the list.
  expect(phonesLine([device('b')], 'me')).toBe('This phone and 1 other');
  expect(phonesLine([], 'me')).toBe('Only this phone');
});

test('another PC says how it is reached, and when it is not', () => {
  const relay = 'https://0123456789abcdef0123456789abcdef.relay.versutus.invalid';
  expect(pcSubtitle(relay)).toBe('Through your relay');
  expect(pcSubtitle('http://192.168.1.20:8760', 'unreachable')).toBe('On your Wi-Fi · not reachable now');
  expect(pcSubtitle('http://100.82.1.5:8760', 'reachable')).toBe('Over Tailscale');
  expect(pcSubtitle('https://pc.example.com')).toBe('Direct address');
  expect(alsoTitle('Ethanspc', 'http://100.82.1.5:8760')).toBe('Also Ethanspc, over Tailscale');
  expect(alsoTitle('Ethanspc', relay)).toBe('Also Ethanspc, through the relay');
  expect(alsoTitle('Ethanspc', 'http://192.168.1.20:8760')).toBe('Also Ethanspc, on your Wi-Fi');
});

test('the sheet gives the route and the address, never the relay’s made-up one', () => {
  expect(sheetWords('http://192.168.1.20:8760', 'unreachable')).toBe(
    'On your Wi-Fi, at 192.168.1.20:8760. Not reachable now.',
  );
  expect(sheetWords('https://0123456789abcdef0123456789abcdef.relay.versutus.invalid')).toBe('Through your relay.');
});

test('old section keys open the matching page', () => {
  expect(sectionFor('providers')).toBe('models');
  expect(sectionFor('environments')).toBe('agents');
  expect(sectionFor('capabilities')).toBe('checks');
  expect(sectionFor('management')).toBeNull();
  expect(sectionFor('status')).toBeNull();
  expect(sectionFor(undefined)).toBeNull();
  expect(sectionFor('nonsense')).toBeNull();
  for (const key of ['models', 'agents', 'notifications', 'phones', 'checks', 'add']) expect(sectionFor(key)).toBe(key);
});
