import { act, create } from 'react-test-renderer';
import { routineHeadlineValue } from '@/components/routines/result-body';
import { FinishSwitch, RoutineFailure } from '@/components/routines/finish-switch';
import type { CronRun } from '@/lib/gateway/cron';
import type { RoutineItem } from '@/lib/routines/routine-list';

jest.mock('@/components/ui', () => ({ BaseSheet: 'BaseSheet', Button: 'Button', GlassSurface: 'GlassSurface', PressableScale: 'PressableScale', SwitchRow: 'SwitchRow', Text: 'Text' }));
jest.mock('@/constants/tokens', () => ({ FontFamily: { serif: 'serif', serifItalic: 'serif-italic', sans: 'sans', sansSemiBold: 'bold', mono: 'mono' } }));
jest.mock('@/lib/storage/key-value', () => ({ keyValueStorage: {} }));
jest.mock('@/components/avatar/live-gem', () => ({ LiveGem: 'LiveGem' }));
jest.mock('@/components/chat/markdown/markdown-text', () => ({ MarkdownText: 'MarkdownText' }));
jest.mock('@/components/material/ground', () => ({ litGround: () => ({}) }));
jest.mock('@/components/material/standing-gem', () => ({ StandingGem: 'StandingGem' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#E278B3', to: '#68234E' } }) }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ textSecondary: '#9CA3AF', border: '#333333' }) }));
const item: RoutineItem = { key: 'backend:h:job', source: 'backend', id: 'job', name: 'Evening maintenance', paused: false, can: { run: true, pause: true, edit: true, remove: true, addSteps: true }, when: { kind: 'tap' }, lastStatus: 'failed', lastRunAt: new Date(2026, 11, 25, 16, 54).toISOString() };
const settings = { hermes: true, failed: true, missed: true, finished: [], autoStart: false };
const tone = { from: '#E278B3', to: '#68234E' };
const save = jest.fn();
const open = jest.fn();
function render(one = item) {
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<FinishSwitch item={one} settings={settings} tone={tone} save={save} />); });
  return tree.root;
}
test('a workflow keeps its headline switch, with no finish switch under it', () => {
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<FinishSwitch item={{ ...item, source: 'gate' }} settings={null} tone={tone} save={save} above="headline" />); });
  expect(tree.root.findAllByType('SwitchRow' as never)).toHaveLength(0);
  expect(JSON.stringify(tree.toJSON())).toContain('headline');
});
test('Tell me when it finishes saves for this routine only', () => {
  const root = render();
  act(() => root.findByProps({ title: 'Tell me when it finishes' }).props.onValueChange(true));
  expect(save).toHaveBeenCalledWith(item.key, true);
});
test('a routine built in Versutus keeps its own switch', () => {
  expect(render({ ...item, source: 'gate' }).findAllByType('SwitchRow' as never)).toHaveLength(0);
});
test('the last failure stands above the switch and opens that run', () => {
  const at = Date.parse(item.lastRunAt!);
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<RoutineFailure item={item} now={new Date(2026, 11, 26, 7).getTime()} runs={[{ id: 'run', jobId: 'job', startedAt: at, status: 'completed', turnCount: 1, error: 'failed' }]} onOpen={open} />); });
  act(() => tree.root.findByType('PressableScale' as never).props.onPress());
  expect(open).toHaveBeenCalledWith('run');
  act(() => tree.update(<RoutineFailure item={item} now={at} runs={[]} onOpen={open} />));
  expect(tree.root.findAllByType('PressableScale' as never)).toHaveLength(0);
});
function opened(runs: CronRun[], at: number) {
  open.mockClear();
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<RoutineFailure item={{ ...item, lastRunAt: new Date(at).toISOString() }} now={at} runs={runs} onOpen={open} />); });
  tree.root.findAllByType('PressableScale' as never).forEach(card => act(() => card.props.onPress()));
  return open.mock.calls.map(([id]) => id);
}
const failedRun = (id: string, startedAt: number, finishedAt: number | null): CronRun =>
  ({ id, jobId: 'job', startedAt, finishedAt, status: 'completed', turnCount: 1, error: 'failed' });
test('the failure opens its run though Hermes stamps the routine a little later', () => {
  const at = Date.parse(item.lastRunAt!);
  const older = failedRun('older', at - 3_700_000, at - 3_600_000);
  const last = failedRun('last', at - 95_000, at - 4_000);
  expect(opened([last, older], at)).toEqual(['last']);
  expect(opened([older, last], at)).toEqual(['last']);
});
test('a failure with no run of its own never opens an older one', () => {
  const at = Date.parse(item.lastRunAt!);
  expect(opened([failedRun('older', at - 3_700_000, at - 3_600_000)], at)).toEqual([]);
  const good: CronRun = { id: 'good', jobId: 'job', startedAt: at - 60_000, finishedAt: at - 30_000, status: 'completed', turnCount: 1 };
  expect(opened([good, failedRun('before', at - 200_000, at - 120_000)], at)).toEqual([]);
  expect(opened([failedRun('later', at + 60_000, at + 90_000)], at)).toEqual([]);
});
test('a routine offers the headline switch only where its source declares it', () => {
  expect(routineHeadlineValue({ source: 'gate' })).toBe(true);
  expect(routineHeadlineValue({ source: 'gate', headline: false })).toBe(false);
  expect(routineHeadlineValue({ source: 'backend', asks: false })).toBe(false);
  expect(routineHeadlineValue({ source: 'backend', asks: true })).toBe(true);
  expect(routineHeadlineValue({ source: 'backend' })).toBeNull();
});
