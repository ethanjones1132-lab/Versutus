/** The words and the line for each moment of pairing through the relay. */
import { relayPairingView } from '@/lib/relay/pairing-flow';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const at = (state: Parameters<typeof relayPairingView>[0]['state'], code: string | null = null) => ({ state, code });

test.each([
  ['codes', 'Too many wrong codes'],
  ['cancelled', 'Cancelled on the PC'],
  ['expired', 'That code ran out'],
] as const)('the PC ending it for %s says so', (ended, title) => {
  const view = relayPairingView({ state: 'closed', code: null, ended });
  expect(view).toMatchObject({ title, body: 'Show a new code on the PC and scan it.', over: true, code: null });
  expect(view.line).toEqual({ phoneCable: 'lit', pcCable: 'cut', pcLit: false });
});

test('a refusal keeps its title and asks for a new code', () => {
  expect(relayPairingView(at('refused'))).toMatchObject({
    title: 'Your PC did not accept this phone',
    body: 'Show a new code on the PC and scan it.',
    over: true,
  });
});

test('a Gate that says nothing ends as pairing stopped', () => {
  expect(relayPairingView(at('waiting'), 'channel', { stopped: true })).toMatchObject({
    title: 'Pairing stopped',
    body: 'Show a new code on the PC and scan it.',
    over: true,
  });
});

test('the line lights piece by piece', () => {
  expect(relayPairingView(at('connecting')).line).toEqual({ phoneCable: 'trying', pcCable: 'off', pcLit: false });
  expect(relayPairingView(at('connecting'), 'channel', { unreachable: true })).toMatchObject({
    title: 'Can’t reach the relay',
    line: { phoneCable: 'cut', pcCable: 'off' },
  });
  expect(relayPairingView(at('waiting')).line).toEqual({ phoneCable: 'lit', pcCable: 'trying', pcLit: false });
  expect(relayPairingView(at('confirm', '482915'))).toMatchObject({
    title: 'Type this on your PC',
    code: '482915',
    line: { phoneCable: 'lit', pcCable: 'trying' },
  });
  expect(relayPairingView(at('ready'), 'done', { name: 'Ethanspc' })).toMatchObject({
    title: 'Ethanspc is with you',
    body: 'It works from anywhere now, and the relay can’t read what passes through it.',
    line: { phoneCable: 'lit', pcCable: 'lit', pcLit: true },
  });
});

test('the code is only ever the one the relay gave', () => {
  expect(relayPairingView(at('waiting', '111111')).code).toBeNull();
  expect(relayPairingView(at('confirm', '111111'), 'access').code).toBeNull();
});
