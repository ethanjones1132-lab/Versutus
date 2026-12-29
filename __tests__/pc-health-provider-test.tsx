import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { PcHealthProvider, usePcHealth } from '@/context/pc-health-provider';
import { GatewayHttpError } from '@/lib/gateway/errors';

const mockGateway = { activeGateway: { id: 'a' }, status: 'connected', pcAlerts: {} as Record<string, unknown> };
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock('@/hooks/use-app-foreground', () => ({ useAppForeground: () => true }));
let seen: ReturnType<typeof usePcHealth>;
let tree: ReactTestRenderer;
function Probe() {
  const health = usePcHealth();
  useEffect(() => { seen = health; }, [health]);
  return null;
}
const element = () => <PcHealthProvider><Probe /></PcHealthProvider>;
const settings = { hermes: true, failed: true, missed: true, finished: [], autoStart: false };
const down = { hermes: [{ id: 'h', label: 'Hermes', state: 'down' as const, due: 0, wontStart: false }], missed: new Map() };
beforeEach(() => { jest.useFakeTimers(); mockGateway.activeGateway = { id: 'a' }; });
afterEach(() => { act(() => tree?.unmount()); jest.useRealTimers(); });
async function mount() { await act(async () => { tree = create(element()); }); }
test('a PC updated while the app is open shows its alerts without reopening the app', async () => {
  const readPcNow = jest.fn().mockRejectedValueOnce(new GatewayHttpError('Not Found', 404)).mockResolvedValue(down);
  mockGateway.pcAlerts = { readPcNow, readAlertSettings: async () => settings };
  await mount();
  expect(seen.now).toBeNull();
  await act(async () => { await jest.advanceTimersByTimeAsync(61_000); });
  expect(seen.settings).toEqual(settings);
});
test('an old Gate gives null and is asked at most once a minute', async () => {
  const readPcNow = jest.fn().mockRejectedValue(new GatewayHttpError('Not Found', 404));
  mockGateway.pcAlerts = { readPcNow };
  await mount();
  await act(async () => { await jest.advanceTimersByTimeAsync(59_000); });
  expect(seen.now).toBeNull();
  expect(readPcNow).toHaveBeenCalledTimes(1);
});
test('an answer from the last PC never shows on this one', async () => {
  let answer!: (value: typeof down) => void;
  const readPcNow = jest.fn().mockReturnValueOnce(new Promise(resolve => { answer = resolve; })).mockResolvedValue({ hermes: [], missed: new Map() });
  mockGateway.pcAlerts = { readPcNow, readAlertSettings: async () => settings };
  await mount();
  mockGateway.activeGateway = { id: 'b' };
  await act(async () => { tree.update(element()); });
  await act(async () => { answer(down); });
  expect(seen.now?.hermes).toEqual([]);
});
test('a refused save puts the switch back and says why', async () => {
  mockGateway.pcAlerts = { readPcNow: async () => down, readAlertSettings: async () => settings, saveAlertSettings: async () => { throw new Error('Refused'); } };
  await mount();
  await act(async () => { await seen.save({ failed: false }); });
  expect(seen.settings?.failed).toBe(true);
  expect(seen.error).toBe('Refused');
});

test('Start Hermes turns to Starting Hermes at once, and back with a reason when it fails', async () => {
  const startHermes = jest.fn().mockResolvedValue(undefined);
  mockGateway.pcAlerts = { readPcNow: async () => down, readAlertSettings: async () => settings, startHermes };
  await mount();
  await act(async () => { await seen.startHermes('h'); });
  expect(seen.now?.hermes[0].state).toBe('starting');
  await act(async () => { await jest.advanceTimersByTimeAsync(3000); });
  expect(seen.now?.hermes[0].state).toBe('down');
  expect(seen.startError).toContain('couldn’t start');
});


test('a save from the last PC never shows on this one', async () => {
  let answer!: (value: typeof settings) => void;
  mockGateway.pcAlerts = {
    readPcNow: async () => down,
    readAlertSettings: async () => settings,
    saveAlertSettings: () => new Promise(resolve => { answer = resolve; }),
  };
  await mount();
  let pending!: Promise<void>;
  await act(async () => { pending = seen.save({ failed: false }); });
  expect(seen.settings?.failed).toBe(false);
  mockGateway.activeGateway = { id: 'b' };
  mockGateway.pcAlerts = { readPcNow: async () => ({ hermes: [], missed: new Map() }), readAlertSettings: async () => settings };
  await act(async () => { tree.update(element()); });
  await act(async () => { answer({ ...settings, failed: false }); await pending; });
  expect(seen.settings?.failed).toBe(true);
  expect(seen.now?.hermes).toEqual([]);
});

test('a PC that cannot read its alert file says so and drops the switches', async () => {
  const readPcNow = jest.fn().mockResolvedValueOnce(down).mockResolvedValue({ ...down, unreadable: true });
  const readAlertSettings = jest.fn().mockResolvedValue(settings);
  mockGateway.pcAlerts = { readPcNow, readAlertSettings };
  await mount();
  expect(seen.settings).toEqual(settings);
  await act(async () => { await jest.advanceTimersByTimeAsync(41_000); });
  expect(seen.now?.unreadable).toBe(true);
  expect(seen.settings).toBeNull();
  expect(readAlertSettings).toHaveBeenCalledTimes(1);
});
