import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { ThreadConfigSheet } from '@/components/chat/thread-config-sheet';
import { errorBannerButton, humanizeGatewayError } from '@/lib/gateway/error-humanizer';

jest.mock('react-native-reanimated', () => ({ Easing: { bezier: () => 0, elastic: () => 0 } }));
jest.mock('@/lib/motion/presets', () => ({ entering: { fadeIn: { duration: () => ({ easing: () => ({}) }) } } }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('@/components/ui', () => {
  const React = require('react');
  return {
    Text: 'Text', Icon: 'Icon', PressableScale: 'PressableScale', BaseSheet: 'BaseSheet',
    EmptyState: 'EmptyState', TextField: 'TextField',
    Button: ({ label }: { label: string }) => React.createElement('Button', { accessibilityLabel: label }, label),
  };
});

const BACKENDS = [
  { id: 'grok-local', label: 'Grok Build', kind: 'environment' as const, adapterId: 'acp', tool: 'grok' },
  { id: 'antigravity-local', label: 'Antigravity', kind: 'environment' as const, adapterId: 'acp', tool: 'antigravity' },
];

function draw(extra: Record<string, unknown> = {}) {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(createElement(ThreadConfigSheet, {
      mode: 'backends',
      onClose: () => undefined,
      backends: BACKENDS,
      selectedBackendId: 'grok-local',
      ...extra,
    }));
  });
  return renderer;
}

test('Runs on shows model, effort and plan only when the Gate listed and read them', () => {
  const bare = draw();
  const bareTree = JSON.stringify(bare.toJSON());
  expect(bareTree).not.toContain('grok-4.7');
  expect(bareTree).not.toContain('14% left this week');
  act(() => bare.unmount());

  const listed = draw({
    runsOnModel: 'grok-4.7',
    runsOnEffort: 'High',
    runsOnPlan: '14% left this week',
  });
  const tree = JSON.stringify(listed.toJSON());
  expect(tree).toContain('grok-4.7');
  expect(tree).toContain('High');
  expect(tree).toContain('14% left this week');
  act(() => listed.unmount());
});

test('a tool that acted without asking is stopped and links to Coding tools', () => {
  const error = Object.assign(new Error('Grok Build changed something without asking, so I stopped it'), {
    code: 'acted_without_asking',
  });
  const humanized = humanizeGatewayError(error);
  expect(humanized.title).toBe('Grok Build changed something without asking, so I stopped it');
  expect(humanized.next).toContain('Coding tools');
  expect(errorBannerButton(humanized.action)).toEqual({ kind: 'setup', label: 'Coding tools' });
});
