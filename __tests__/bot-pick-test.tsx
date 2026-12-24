import { type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BotPick } from '@/components/tools/bot-pick';

jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/hooks/use-crest-fleet', () => ({
  useBotCrest: () => ({ tone: { from: '#ff0000', to: '#880000' } }),
}));
jest.mock('@/components/ui', () => ({ Text: 'Text' }));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: jest.fn(async () => {}) } }));

const bots = [
  { id: 'a', displayName: 'Claude Code' },
  { id: 'b', displayName: 'Curator' },
];
let view: ReactTestRenderer;
afterEach(async () => {
  await act(async () => view.unmount());
});

test('one pick is a radio named in full, showing the first name', async () => {
  const press = jest.fn();
  await act(async () => {
    view = create(<BotPick bots={bots} selected={['a']} onPress={press} />);
  });
  const tiles = view.root.findAll((n) => !!n.props.accessibilityRole && typeof n.props.onPress === 'function');
  expect(tiles.map((t) => [t.props.accessibilityRole, t.props.accessibilityLabel])).toEqual([
    ['radio', 'Claude Code'],
    ['radio', 'Curator'],
  ]);
  expect(tiles[0].props.accessibilityState).toEqual({ checked: true, disabled: false });
  expect(tiles[1].props.accessibilityState).toEqual({ checked: false, disabled: false });
  expect(view.root.findAllByType('Text' as ElementType).map((t) => t.props.children)).toEqual([
    'Claude',
    'Curator',
  ]);
  await act(async () => tiles[1].props.onPress());
  expect(press).toHaveBeenCalledWith('b');
});

test('several picks are checkboxes, and a full set leaves the rest unavailable', async () => {
  await act(async () => {
    view = create(
      <BotPick bots={bots} multiple selected={['a']} disabled={(id) => id === 'b'} onPress={jest.fn()} />,
    );
  });
  const tiles = view.root.findAll((n) => !!n.props.accessibilityRole && typeof n.props.onPress === 'function');
  expect(tiles[0].props.accessibilityRole).toBe('checkbox');
  expect(tiles[1].props.accessibilityState).toEqual({ checked: false, disabled: true });
  expect(tiles[1].props.disabled).toBe(true);
});
