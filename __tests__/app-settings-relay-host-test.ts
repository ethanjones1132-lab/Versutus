import { onboardingCompletionForAddedGateway } from '@/lib/onboarding/completion-from-add';
import { loadAppSettings, saveAppSettings } from '@/lib/settings/app-settings';
import { keyValueStorage } from '@/lib/storage/key-value';

jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() },
}));

const mockGet = keyValueStorage.getItem as jest.Mock;
const mockSet = keyValueStorage.setItem as jest.Mock;

const ROOM = 'a'.repeat(32);
const RELAY_URL = `https://${ROOM}.relay.versutus.invalid`;
const RELAY_HOST = `${ROOM}.relay.versutus.invalid`;

beforeEach(() => jest.clearAllMocks());

const written = () => JSON.parse(mockSet.mock.calls.at(-1)![1] as string);

describe('a relay PC’s made-up host is not an address', () => {
  test('adding a relay PC stores no host and no name for it', async () => {
    mockGet.mockResolvedValue(null);
    const next = await saveAppSettings(onboardingCompletionForAddedGateway(RELAY_URL, {}));
    expect(next.onboardingComplete).toBe(true);
    expect(written()).not.toHaveProperty('tailscaleHost');
    expect(written()).not.toHaveProperty('pcName');
  });

  test.each([RELAY_HOST, RELAY_URL])('a stored %s reads as empty', async (tailscaleHost) => {
    mockGet.mockResolvedValue(JSON.stringify({ tailscaleHost, pcName: 'Aaaa', lastSuccessfulUrl: RELAY_URL }));
    const settings = await loadAppSettings();
    expect(settings.tailscaleHost).toBeUndefined();
    expect(settings.pcName).toBeUndefined();
    expect(settings.lastSuccessfulUrl).toBe(RELAY_URL);
  });

  test('a relay host does not overwrite a real one', async () => {
    mockGet.mockResolvedValue(JSON.stringify({ tailscaleHost: 'desk.ts.net', pcName: 'Desk' }));
    const next = await saveAppSettings({ tailscaleHost: RELAY_HOST, pcName: 'Aaaa' });
    expect(next).toMatchObject({ tailscaleHost: 'desk.ts.net', pcName: 'Desk' });
  });
});
