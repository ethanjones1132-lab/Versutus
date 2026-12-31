import { act, create } from 'react-test-renderer';
import type { HermesNow } from '@/lib/alerts/alerts';
import { DrawerBots } from '@/components/nav/drawer-bots';
import { HermesDown } from '@/components/opening/hermes-down';

jest.mock('@/constants/tokens', () => ({ FontFamily: { serifItalic: 'italic', sansSemiBold: 'bold' } }));
jest.mock('@/components/material/standing-gem', () => ({ StandingGem: 'StandingGem' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#8B7CFF' } }) }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ statusConnecting: '#ECD08F', background: '#08080A' }) }));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: async () => {} } }));
jest.mock('@/components/ui', () => ({ Text: 'Text', PressableScale: 'PressableScale' }));
const down = { id: 'h', label: 'Hermes', state: 'down' as const, due: 2, since: new Date(2026, 11, 25, 23, 45).getTime(), wontStart: false };
const now = new Date(2026, 11, 26, 7).getTime();
const onStart = jest.fn();
const onSwitch = jest.fn();
function render(h: HermesNow = down, names = ['Claude Code', 'Codex']) {
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<HermesDown hermes={h} now={now} readyNames={names} onStart={onStart} onSwitch={onSwitch} />); });
  return tree.root;
}
test('down shows the title, since when, and both keys', () => {
  const root = render();
  expect(root.findAllByProps({ accessibilityLabel: 'Start Hermes' })).toHaveLength(1);
  const title = root.findAllByType('Text' as never).flatMap(node => [node.props.children].flat()).filter(child => typeof child === 'string').join(' ');
  expect(title).toContain('Hermes');
  expect(title).toContain('stopped');
  expect(root.findAllByProps({ accessibilityLabel: 'Use another Bot' })).toHaveLength(1);
  expect(root.findAllByType('Text' as never).flatMap(n => ([n.props.children].flat()).filter(child => typeof child === 'string')).join(' ')).toContain('2 routines have been due since.');
});
test('starting shows Starting Hermes and no Start key', () => {
  const root = render({ ...down, state: 'starting' });
  expect(root.findAllByProps({ accessibilityLabel: 'Start Hermes' })).toHaveLength(0);
  expect(root.findAllByType('Text' as never).flatMap(n => ([n.props.children].flat()).filter(child => typeof child === 'string')).join(' ')).toContain('Starting Hermes');
});
test('won’t start says Hermes won’t start', () => {
  const root = render({ ...down, wontStart: true });
  expect(root.findAllByType('Text' as never).flatMap(n => ([n.props.children].flat()).filter(child => typeof child === 'string')).join(' ')).toContain('won’t start');
});
test('Use another Bot offers only Bots that can answer, and is absent with none', () => {
  const root = render(down, []);
  expect(root.findAllByProps({ accessibilityLabel: 'Use another Bot' })).toHaveLength(0);
});


test('no Hermes Bot reads Ready, Finished or Working while it is down in the drawer', () => {
  const bots = ['a', 'b', 'c'].map(id => ({ id, displayName: id, routable: true }));
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<DrawerBots bots={bots} hint={false} teach={false} note={null}
    states={new Map([
      ['a', { kind: 'down', starting: false }],
      ['b', { kind: 'waiting' }],
      ['c', { kind: 'down', starting: true }],
    ])} onPressBot={jest.fn()} onHoldBot={jest.fn()} onRetry={jest.fn()} />); });
  expect(tree.root.findByProps({ accessibilityLabel: 'Chat with a, Hermes is down' })).toBeTruthy();
  expect(tree.root.findByProps({ accessibilityLabel: 'Chat with b, waiting on you' })).toBeTruthy();
  expect(tree.root.findByProps({ accessibilityLabel: 'Chat with c, Hermes is starting' })).toBeTruthy();
});

test('a one-word Bot name in the drawer shrinks to fit and never breaks in the middle', () => {
  const bots = ['Antigravity', 'Claude Code'].map(name => ({ id: name, displayName: name, routable: true }));
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<DrawerBots bots={bots} hint={false} teach={false} note={null}
    states={new Map()} onPressBot={jest.fn()} onHoldBot={jest.fn()} onRetry={jest.fn()} />); });
  const label = (name: string) => tree.root.findAllByType('Text' as never)
    .find(node => node.props.children === name)!.props;
  expect(label('Antigravity')).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true });
  expect(label('Claude Code')).toMatchObject({ numberOfLines: 2, adjustsFontSizeToFit: false });
});
