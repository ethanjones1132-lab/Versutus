import { act, create } from 'react-test-renderer';
import { BriefLink } from '@/components/brief/brief-link';

const mockPush = jest.fn();
let mockSettings: unknown = null;
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/context/pc-health-provider', () => ({ usePcHealth: () => ({ settings: mockSettings }) }));
jest.mock('@/components/ui', () => ({ RowGroup: 'RowGroup', RowGroupRow: 'RowGroupRow' }));

function render() {
  let tree!: ReturnType<typeof create>;
  act(() => { tree = create(<BriefLink focused />); });
  return tree.root;
}

test('Activity offers the brief only on a PC that can write one', () => {
  for (const settings of [null, { hermes: true }]) {
    mockSettings = settings;
    expect(render().findAllByType('RowGroupRow' as never)).toHaveLength(0);
  }
  // Offered whether or not the morning notice is on: the page reads any time.
  mockSettings = { brief: { on: false, at: 420 } };
  const row = render().findByType('RowGroupRow' as never);
  act(() => row.props.onPress());
  expect(mockPush).toHaveBeenCalledWith('/brief');
});
