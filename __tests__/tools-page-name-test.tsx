import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ToolsPage } from '@/components/tools/tools-page';

// The page's header names the PC it is connected to. Everything under it is a
// leaf here.

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), setParams: jest.fn() }),
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
}));
jest.mock('@/components/ui', () => ({
  AppHeader: ({ status }: { status?: unknown }) => status ?? null,
  BaseSheet: 'BaseSheet',
  Screen: 'Screen',
  Text: 'Text',
  Button: 'Button',
}));
jest.mock('@/components/tools/terminal-card', () => ({
  TerminalCard: 'TerminalCard',
  connectionLine: (name: string, connected: boolean) => `${connected ? 'Connected to' : 'Can’t reach'} ${name}`,
}));
jest.mock('@/components/tools/terminal-full', () => ({ TerminalFull: 'TerminalFull' }));
jest.mock('@/components/chat/chat-empty-state', () => ({ ChatEmptyState: 'ChatEmptyState' }));
jest.mock('@/components/tools/deck', () => ({ Deck: 'Deck' }));
jest.mock('@/components/tools/button-sheet', () => ({ ButtonSheet: 'ButtonSheet' }));
jest.mock('@/components/tools/run-output-sheet', () => ({ RunOutputSheet: 'RunOutputSheet' }));
jest.mock('@/components/tools/bot-tools', () => ({ BotTools: 'BotTools' }));
jest.mock('@/components/tools/council-panel', () => ({ CouncilPanel: 'CouncilPanel', COUNCIL_NOTE: '' }));
jest.mock('@/components/tools/workflow-list', () => ({ WorkflowList: 'WorkflowList' }));
jest.mock('@/components/tools/files-section', () => ({ FilesSection: 'FilesSection' }));
jest.mock('@/components/tools/usage-card', () => ({ UsageCard: 'UsageCard' }));
jest.mock('@/components/tools/use-front-bot', () => ({ useFrontBot: () => ({ tone: {} }) }));
jest.mock('@/components/nav/drawer-menu-button', () => ({ DrawerMenuButton: 'DrawerMenuButton' }));
jest.mock('@/components/nav/tab-bar', () => ({ TabBar: 'TabBar' }));
jest.mock('@/lib/stage/use-stage-hold', () => ({ useStageHold: () => ({ onScroll: () => undefined }) }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({}) }));
jest.mock('@/lib/motion/ambient-parallax', () => ({
  useAmbientParallaxScroll: () => ({ parallaxY: 0, onScroll: () => undefined }),
}));
jest.mock('@/lib/motion/screen-edges', () => ({ screenEdgesFor: () => [] }));
jest.mock('@/context/tools-provider', () => ({
  useTools: () => ({ scope: 'gw', setView: () => undefined, disarm: () => undefined, folders: [], workflows: { workflows: [], runs: [] } }),
}));
jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => ({
    activeGateway: { id: 'gw', name: 'Studio' },
    status: 'connected',
    capabilitySnapshot: { status: 'ready', groups: [] },
    settings: { pcName: 'Ethanspc' },
  }),
}));

test('Tools names the connected PC, not a saved address', () => {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(ToolsPage));
  });
  const drawn = JSON.stringify(renderer.toJSON());
  expect(drawn).toContain('Connected to Studio');
  expect(drawn).not.toContain('Ethanspc');
  act(() => renderer.unmount());
});
