/** The waiting tray opens when tapped, and only then. */
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { useOpeningBot } from '@/components/opening/use-opening-bot';
import type { WaitingItem } from '@/lib/activity/bot-state';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/lib/gateway/bot-home-store', () => ({
  saveDefaultBot: jest.fn(),
  useBotHome: () => ({ defaultId: 'writer', pins: [] }),
  useBotHomeAsked: () => true,
}));

const bots = ['writer', 'coder'].map((id) => ({ id, displayName: id, routable: true }));
const question = (botId: string) => ({ botId }) as unknown as WaitingItem;

test('once the last question is answered, the next one does not reopen the tray', () => {
  let opening!: ReturnType<typeof useOpeningBot>;
  function Probe({ waiting }: { waiting: WaitingItem[] }) {
    opening = useOpeningBot({ gatewayId: 'g', bots, loading: false, status: 'connected', waiting });
    return null;
  }
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(createElement(Probe, { waiting: [question('coder')] }));
  });
  act(() => opening.setTray(true));
  expect(opening.front?.id).toBe('coder');
  act(() => renderer.update(createElement(Probe, { waiting: [] })));
  act(() => renderer.update(createElement(Probe, { waiting: [question('coder')] })));
  expect(opening.trayOpen).toBe(false);
  expect(opening.front?.id).toBe('writer');
  act(() => opening.setTray(true));
  expect(opening.trayOpen).toBe(true);
  act(() => renderer.unmount());
});
