import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { CodingTools } from '@/components/gateway/coding-tools';
import type { CodingTool } from '@/lib/gateway/environment-client';

jest.mock('react-native-reanimated', () => ({ Easing: { bezier: () => 0, elastic: () => 0 } }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('@/components/ui', () => {
  const React = require('react');
  return {
    Text: 'Text', Icon: 'Icon', PressableScale: 'PressableScale',
    Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) =>
      React.createElement('Button', { accessibilityRole: 'button', accessibilityLabel: label, onPress, disabled }, label),
  };
});
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn().mockResolvedValue(undefined) }));

const GROK_FOUND: CodingTool = { tool: 'grok', label: 'Grok Build', state: 'found' };
const AGY_MISSING: CodingTool = {
  tool: 'antigravity', label: 'Antigravity', state: 'missing',
  installCommand: 'irm https://antigravity.google/cli/install.ps1 | iex',
};
const AGY_OLD: CodingTool = {
  tool: 'antigravity', label: 'Antigravity', state: 'old',
  installCommand: 'irm https://antigravity.google/cli/install.ps1 | iex',
};
const AGY_SIGNED_OUT: CodingTool = {
  tool: 'antigravity', label: 'Antigravity', state: 'signed-out', signInCommand: 'agy login',
};

function draw(tools: CodingTool[] | null, onConnect = jest.fn(), onSomethingElse = jest.fn(), busyTool: string | null = null) {
  let renderer!: ReturnType<typeof create>;
  act(() => {
    renderer = create(createElement(CodingTools, { tools, onConnect, onSomethingElse, busyTool }));
  });
  return { renderer, onConnect, onSomethingElse };
}

const buttons = (renderer: ReturnType<typeof create>) =>
  renderer.root.findAll((node) => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function');

test('each state has its words and at most one action', () => {
  const found = draw([GROK_FOUND, AGY_MISSING]);
  const tree = JSON.stringify(found.renderer.toJSON());
  expect(tree).toContain('On your PC, signed in');
  expect(tree).toContain('Not on your PC yet');
  expect(tree).toContain('irm https://antigravity.google/cli/install.ps1 | iex');
  expect(buttons(found.renderer).map((b) => b.props.accessibilityLabel)).toEqual(['Connect', 'Copy irm https://antigravity.google/cli/install.ps1 | iex', 'Something else']);
  act(() => found.renderer.unmount());

  const old = draw([AGY_OLD]);
  expect(JSON.stringify(old.renderer.toJSON())).toContain('Needs a newer version');
  expect(buttons(old.renderer).some((b) => b.props.accessibilityLabel === 'Connect')).toBe(false);
  act(() => old.renderer.unmount());

  const out = draw([AGY_SIGNED_OUT]);
  expect(JSON.stringify(out.renderer.toJSON())).toContain('agy login');
  expect(buttons(out.renderer).map((b) => b.props.accessibilityLabel)).toEqual(['Copy agy login', 'Something else']);
  act(() => out.renderer.unmount());
});

test('the line about approving everything shows only when the Gate says so', () => {
  const quiet = draw([GROK_FOUND]);
  expect(JSON.stringify(quiet.renderer.toJSON())).not.toContain('approve everything');
  act(() => quiet.renderer.unmount());
  const loud = draw([{ ...GROK_FOUND, approvesAll: true }]);
  expect(JSON.stringify(loud.renderer.toJSON())).toContain('approve everything by itself');
  expect(JSON.stringify(loud.renderer.toJSON())).toContain('From here it will always ask you first.');
  act(() => loud.renderer.unmount());
});

test('Connect cannot be tapped twice, and Something else opens the old form', () => {
  let resolve: () => void = () => undefined;
  const onConnect = jest.fn(() => new Promise<void>((done) => { resolve = done; }));
  const onSomethingElse = jest.fn();
  const { renderer } = draw([GROK_FOUND], onConnect, onSomethingElse);
  const connect = buttons(renderer).find((b) => b.props.accessibilityLabel === 'Connect')!;
  act(() => { connect.props.onPress(); connect.props.onPress(); });
  expect(onConnect).toHaveBeenCalledTimes(1);
  act(() => resolve());
  const other = buttons(renderer).find((b) => b.props.accessibilityLabel === 'Something else')!;
  act(() => other.props.onPress());
  expect(onSomethingElse).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});

test('an old Gate shows only Something else', () => {
  const { renderer, onSomethingElse } = draw(null);
  expect(buttons(renderer).map((b) => b.props.accessibilityLabel)).toEqual(['Something else']);
  act(() => buttons(renderer)[0].props.onPress());
  expect(onSomethingElse).toHaveBeenCalledTimes(1);
  act(() => renderer.unmount());
});

test('a connected tool has no Connect button and shows its logo under Connected', () => {
  const { renderer } = draw([{ ...GROK_FOUND, state: 'connected' }]);
  const tree = JSON.stringify(renderer.toJSON());
  expect(tree).toContain('Connected');
  expect(buttons(renderer).some((b) => b.props.accessibilityLabel === 'Connect')).toBe(false);
  act(() => renderer.unmount());
});
