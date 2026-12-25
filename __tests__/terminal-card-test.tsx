import { type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { TerminalCard } from '@/components/tools/terminal-card';

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/context/shell-provider', () => ({
  useShell: () => ({ mode: 'line', phase: 'none', lines: [{ text: 'old output' }] }),
}));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ accent: '#8888ff', accentDeep: '#222266' }) }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/tools/top-light', () => ({ FootLight: 'FootLight', GlassSheen: 'GlassSheen', UnderPool: 'UnderPool' }));

let view: ReactTestRenderer;
const said = () => JSON.stringify(view.toJSON());
afterEach(async () => {
  await act(async () => view.unmount());
});

test('with no shell to open the card only says why', async () => {
  await act(async () => {
    view = create(<TerminalCard onOpen={() => {}} unavailable="No shell on this gateway" />);
  });
  expect(said()).toContain('No shell on this gateway');
  expect(said()).not.toContain('old output');
  expect(said()).not.toContain('❯');
  expect(view.root.findAllByType('Icon' as ElementType)).toHaveLength(0);
});

test('with a shell to open the card shows its lines', async () => {
  await act(async () => {
    view = create(<TerminalCard onOpen={() => {}} />);
  });
  expect(said()).toContain('old output');
});
