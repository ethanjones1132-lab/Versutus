import { act, create } from 'react-test-renderer';
import { TellMeWhen } from '@/components/gateway/tell-me-when';
import type { AlertSettings } from '@/lib/alerts/alerts';

jest.mock('@/components/ui', () => ({ SwitchRow: 'SwitchRow', RowGroup: 'RowGroup', RowGroupRow: 'RowGroupRow', GlassSurface: 'GlassSurface', Text: 'Text', ConfirmSheet: 'ConfirmSheet' }));
jest.mock('@/components/tools/section-head', () => ({ SectionHead: 'SectionHead' }));
jest.mock('@/components/gateway/morning-brief-setting', () => ({ MorningBriefSetting: 'MorningBriefSetting' }));
const defaults: AlertSettings = { hermes: true, failed: true, missed: true, finished: [], autoStart: false };
const save = jest.fn();
const openRoutines = jest.fn();
function render(settings = defaults, enabled = true, canManage = true) {
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<TellMeWhen settings={settings} enabled={enabled} canManage={canManage} pcName="EthansPC" save={save} openRoutines={openRoutines} />); });
  return tree.root;
}
beforeEach(() => save.mockClear());
test('each switch saves only itself', () => {
  const root = render();
  act(() => root.findByProps({ title: 'A routine fails' }).props.onValueChange(false));
  expect(save).toHaveBeenCalledWith({ failed: false });
  act(() => root.findByProps({ title: 'Hermes stops or comes back' }).props.onValueChange(false));
  act(() => root.findByProps({ title: 'A routine misses its time' }).props.onValueChange(false));
  expect(save.mock.calls).toEqual([[{ failed: false }], [{ hermes: false }], [{ missed: false }]]);
});
test('turning start again on asks first, turning it off does not', () => {
  const root = render();
  act(() => root.findByProps({ title: 'Start Hermes again by itself' }).props.onValueChange(true));
  expect(save).not.toHaveBeenCalled();
  const sheet = root.findByType('ConfirmSheet' as never);
  expect(sheet.props.visible).toBe(true);
  act(() => sheet.props.onConfirm());
  expect(save).toHaveBeenCalledWith({ autoStart: true });
  const on = render({ ...defaults, autoStart: true });
  act(() => on.findByProps({ title: 'Start Hermes again by itself' }).props.onValueChange(false));
  expect(save).toHaveBeenLastCalledWith({ autoStart: false });
});
test('notifications off dims the first group and says to turn them on', () => {
  const root = render(defaults, false);
  expect(root.findByProps({ title: 'A routine fails' }).props.disabled).toBe(true);
  expect(root.findByProps({ title: 'Start Hermes again by itself' }).props.disabled).toBeFalsy();
  expect(root.findAllByType('Text' as never).some(n => String(n.props.children).includes('Turn on push notifications'))).toBe(true);
});
test('a phone without routines:manage sees start again as text, not a switch', () => {
  const root = render(defaults, true, false);
  expect(root.findAllByType('SwitchRow' as never).some(n => n.props.title === 'Start Hermes again by itself')).toBe(false);
});
test('none, 1 and 2 on read right', () => {
  for (const [finished, words] of [[[], 'None are on.'], [['a'], '1 is on.'], [['a', 'b'], '2 are on.']] as const) {
    const root = render({ ...defaults, finished: [...finished] });
    expect(root.findByProps({ title: 'A routine finishes' }).props.subtitle).toContain(words);
  }
});
test('the morning brief is offered only by a PC that can write one', () => {
  expect(render().findAllByType('MorningBriefSetting' as never)).toHaveLength(0);
  const setting = render({ ...defaults, brief: { on: false, at: 420 } }).findByType('MorningBriefSetting' as never);
  expect(setting.props.value).toEqual({ on: false, at: 420 });
  act(() => setting.props.save({ on: true, at: 420 }));
  expect(save).toHaveBeenCalledWith({ brief: { on: true, at: 420 } });
});
