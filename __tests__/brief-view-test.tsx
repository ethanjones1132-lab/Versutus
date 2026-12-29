import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BriefView } from '@/components/brief/brief-view';
import type { Brief } from '@/lib/brief/brief';

jest.mock('@/components/ui', () => ({ RowGroup: 'RowGroup', RowGroupRow: 'RowGroupRow', Text: 'Text' }));
jest.mock('@/components/tools/section-head', () => ({ SectionHead: 'SectionHead' }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ accent: '#8B7CFF' }) }));

const NOW = new Date(2026, 11, 29, 7, 0).getTime();
const empty: Brief = {
  at: NOW, since: NOW - 13 * 3_600_000, waiting: [],
  overnight: { results: [], total: 0, failed: 0, unreadable: false }, today: [],
  partial: { waiting: false, today: false }, notes: [],
};
const onOpen = jest.fn();
let renderer: ReactTestRenderer;
function render(brief: Brief) {
  act(() => { renderer = create(<BriefView brief={brief} hour12 onOpen={onOpen} />); });
  return renderer.root;
}
const rows = () => renderer.root.findAllByType('RowGroupRow' as never).map((row) => [row.props.title, row.props.subtitle]);
const words = () => renderer.root.findAllByType('Text' as never).map((node) => [node.props.children].flat().join(''));
beforeEach(() => onOpen.mockClear());

test('an empty morning says so in each block', () => {
  render(empty);
  expect(renderer.root.findAllByType('SectionHead' as never).map((head) => head.props.title))
    .toEqual(['Waiting for you', 'Since 6 PM yesterday', 'Due today']);
  expect(words()).toEqual(['No approvals, questions or missed routines.', 'Nothing has run since then.', 'Nothing else is due today.']);
});

test('each row says what it is and opens its own place', () => {
  const brief: Brief = {
    ...empty,
    waiting: [
      { kind: 'approval', id: 'a1', title: 'Run a command' },
      { kind: 'missed', routine: 'backend:h:j', title: 'Digest', due: new Date(2026, 11, 29, 6, 0).getTime() },
    ],
    overnight: {
      results: [
        { id: 'r1', routine: 'gate:w', name: 'Nightly', startedAt: NOW - 3_600_000, end: 'failed', why: { text: 'The model refused.' } },
        { id: 'r2', routine: 'gate:x', name: 'Backup', startedAt: new Date(2026, 11, 28, 22, 15).getTime(), end: 'finished', headline: 'Copied 12 files' },
      ],
      total: 25, failed: 1, unreadable: false,
    },
    today: [{ routine: 'gate:w', name: 'Nightly', at: new Date(2026, 11, 29, 21, 30).getTime() }],
    notes: ['Questions couldn’t be read.'],
  };
  render(brief);
  expect(rows()).toEqual([
    ['Run a command', 'Needs your approval'],
    ['Digest', 'Has not run. It was due at 6:00 AM.'],
    ['Nightly', 'Failed at 6:00 AM. The model refused.'],
    ['Backup', 'Copied 12 files'],
    ['Nightly', '9:30 PM'],
  ]);
  expect(words()).toContain('Questions couldn’t be read.');
  expect(words()).toContain('23 more are in Results.');
  act(() => renderer.root.findAllByType('RowGroupRow' as never)[0].props.onPress());
  expect(onOpen).toHaveBeenLastCalledWith({ to: 'activity' });
  act(() => renderer.root.findAllByType('RowGroupRow' as never)[1].props.onPress());
  expect(onOpen).toHaveBeenLastCalledWith({ to: 'routine', routine: 'backend:h:j' });
  act(() => renderer.root.findAllByType('RowGroupRow' as never)[2].props.onPress());
  expect(onOpen).toHaveBeenLastCalledWith({ to: 'result', row: brief.overnight.results[0] });
  act(() => renderer.root.findAllByType('RowGroupRow' as never)[4].props.onPress());
  expect(onOpen).toHaveBeenLastCalledWith({ to: 'routine', routine: 'gate:w' });
});

test('a block with a source missing is not called empty', () => {
  render({ ...empty, partial: { waiting: true, today: true }, notes: ['Approvals couldn’t be read.'] });
  expect(words()).not.toContain('No approvals, questions or missed routines.');
  expect(words()).not.toContain('Nothing else is due today.');
  expect(words()).toContain('Approvals couldn’t be read.');
});

test('results that cannot be read are not called none', () => {
  render({ ...empty, overnight: { results: [], total: 0, failed: 0, unreadable: true }, notes: ['Results on this PC couldn’t be read.'] });
  expect(words()).not.toContain('Nothing has run since then.');
  expect(words()).toContain('Results on this PC couldn’t be read.');
});
