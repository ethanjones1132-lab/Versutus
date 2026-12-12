import { act, create } from 'react-test-renderer';

const mockSubmitPairingCode = jest.fn();
jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => ({ submitPairingCode: mockSubmitPairingCode }),
}));
jest.mock('@/components/ui', () => ({
  Card: 'Card',
  PressableScale: 'PressableScale',
  Text: 'Text',
  TextField: 'TextField',
}));
jest.mock('@/constants/tokens', () => ({ Radius: { md: 8 }, Spacing: { one: 4, two: 8, three: 12 } }));

jest.mock('@/hooks/use-tokens', () => ({
  useTokens: () => ({ accent: '#a0f', border: '#333', textPrimary: '#fff' }),
}));
jest.mock('@/components/device-id-row', () => ({ DeviceIdRow: 'DeviceIdRow' }));

import { PairingPanel } from '@/components/pairing-panel';

const gatePairing = { remediationHint: 'node gate/cli.mjs pair open' };

describe('PairingPanel code entry', () => {
  beforeEach(() => mockSubmitPairingCode.mockReset().mockResolvedValue({ status: 'code-rejected' }));

  test('normalises the Gate code before submitting', async () => {
    let tree!: ReturnType<typeof create>;
    act(() => { tree = create(<PairingPanel deviceId="device-1" pairingDetails={gatePairing} />); });
    const field = tree.root.findByProps({ accessibilityLabel: 'Pairing code printed by the Gate' });
    act(() => field.props.onChangeText(' abcd - 2345 '));
    const button = tree.root.findByProps({ accessibilityLabel: 'Submit pairing code' });
    await act(async () => { await button.props.onPress(); });
    expect(mockSubmitPairingCode).toHaveBeenCalledWith('ABCD2345');
    expect(tree.root.findByProps({ accessibilityRole: 'alert' }).props.accessibilityLabel)
      .toContain('Wrong or expired code');
  });

  test('refuses an empty code without sending a request', async () => {
    let tree!: ReturnType<typeof create>;
    act(() => { tree = create(<PairingPanel deviceId="device-1" pairingDetails={gatePairing} />); });
    const button = tree.root.findByProps({ accessibilityLabel: 'Submit pairing code' });
    await act(async () => { await button.props.onPress(); });
    expect(mockSubmitPairingCode).not.toHaveBeenCalled();
    expect(tree.root.findByProps({ accessibilityRole: 'alert' }).props.accessibilityLabel)
      .toContain('Enter the code');
  });

  test('uses Gate commands when the retry hint names the Gate CLI', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(
        <PairingPanel
          deviceId="device-1"
          pairingDetails={{ remediationHint: 'Wrong or expired code — run node gate/cli.mjs pair open again.' }}
        />,
      );
    });
    const copyValues = tree.root.findAllByType('Text' as never)
      .map((node) => String(node.props.children ?? ''))
      .join('\n');
    expect(copyValues).toContain('node gate/cli.mjs pair list');
    expect(copyValues).toContain('node gate/cli.mjs pair approve <requestId>');
  });

  test('does not show a Gate code field in a non-Gate pairing flow', () => {
    let tree!: ReturnType<typeof create>;
    act(() => {
      tree = create(<PairingPanel deviceId="device-1" pairingDetails={{ requestId: 'req-123' }} />);
    });
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Pairing code printed by the Gate' })).toHaveLength(0);
  });
});
