// Content dissolves where it meets the header and the tab bar. The fade belongs
// to the content, so nothing is painted over the stage behind it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { SCROLL_FADE } from '@/lib/motion/scroll-fade';

const PAGES = [
  'app/(tabs)/activity.tsx',
  'app/fleet.tsx',
  'app/gateway/capabilities.tsx',
  'app/gateway/diagnostics.tsx',
  'app/gateway/settings.tsx',
  'app/routines/index.tsx',
  'app/usage/index.tsx',
  'app/usage/[plan].tsx',
  'app/usage/bot/[botId].tsx',
  'components/bots/bots-page.tsx',
  'components/chat/chat-screen.tsx',
  'components/chat/group-room-view.tsx',
  'components/gateway/gateways-page.tsx',
  'components/tools/tools-page.tsx',
];

test('both ends of a page fade', () => {
  expect(SCROLL_FADE.fadingEdgeLength.start).toBeGreaterThan(0);
  expect(SCROLL_FADE.fadingEdgeLength.end).toBeGreaterThan(0);
});

test.each(PAGES)('%s fades its own content', (page) => {
  const source = readFileSync(join(__dirname, '..', 'src', page), 'utf8');
  expect(source).toContain('{...SCROLL_FADE}');
  expect(source).not.toMatch(/scrolled=\{/);
});
