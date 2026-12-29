import { act, create } from 'react-test-renderer';
import { MorningBriefSetting } from '@/components/gateway/morning-brief-setting';

jest.mock('@/components/ui', () => ({
  SwitchRow: 'SwitchRow', RowGroupRow: 'RowGroupRow', GlassSurface: 'GlassSurface', Text: 'Text', PressableScale: 'PressableScale',
  // The footer is a prop of the real sheet; rendered here so its button can be pressed.
  BaseSheet: ({ footer, children, ...props }: { footer?: React.ReactNode; children?: React.ReactNode }) => {
    const { createElement } = jest.requireActual('react');
    return createElement('BaseSheet', props, children, footer);
  },
}));
jest.mock('@/components/tools/section-head', () => ({ SectionHead: 'SectionHead' }));
jest.mock('@/components/routines/time-wheel', () => ({ TimeWheel: 'TimeWheel' }));
jest.mock('@/constants/tokens', () => ({ FontFamily: {} }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ accent: '#8B7CFF' }) }));
jest.mock('@/lib/routines/day-words', () => ({
  ...jest.requireActual('@/lib/routines/day-words'),
  deviceHour12: () => true,
}));

const save = jest.fn();
function render(value = { on: false, at: 420 }, enabled = true) {
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<MorningBriefSetting value={value} enabled={enabled} save={save} />); });
  return tree.root;
}
beforeEach(() => save.mockClear());

test('the switch keeps the time it had', () => {
  const root = render();
  act(() => root.findByProps({ title: 'Morning brief' }).props.onValueChange(true));
  expect(save).toHaveBeenCalledWith({ on: true, at: 420 });
});

test('a new time is saved only when Save is pressed', () => {
  const root = render({ on: true, at: 420 });
  const row = root.findByProps({ title: 'Time' });
  expect(row.props.subtitle).toBe('7:00 AM');
  const sheet = () => root.findByType('BaseSheet' as never);
  expect(sheet().props.visible).toBe(false);
  act(() => row.props.onPress());
  expect(sheet().props.visible).toBe(true);
  act(() => root.findByType('TimeWheel' as never).props.onChange({ hour: 6, minute: 30 }));
  expect(save).not.toHaveBeenCalled();
  act(() => root.findByProps({ accessibilityLabel: 'Save' }).props.onPress());
  expect(save).toHaveBeenCalledWith({ on: true, at: 390 });
  expect(sheet().props.visible).toBe(false);
});

test('with notifications off it cannot be turned on', () => {
  const root = render({ on: false, at: 420 }, false);
  expect(root.findByProps({ title: 'Morning brief' }).props.disabled).toBe(true);
  expect(root.findByProps({ title: 'Time' }).props.onPress).toBeUndefined();
});
