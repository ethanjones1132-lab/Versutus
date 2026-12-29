import { createElement, type ReactNode } from 'react';
import { ScrollView, Text as RNText } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

// Commenting on lines, sending the comments as one message, and discarding a
// file with a copy kept. docs/plans/2026-12-28-review-code-changes.md.

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({}) }));
jest.mock('@/components/ui', () => {
  const React = require('react') as typeof import('react');
  const Native = require('react-native') as typeof import('react-native');
  const pressable = (label: string, onPress?: () => void, disabled?: boolean) =>
    React.createElement(Native.Pressable, { accessibilityLabel: label, onPress, disabled }, React.createElement(Native.Text, null, label));
  return {
    BaseSheet: ({ children, footer }: { children: ReactNode; footer?: ReactNode }) =>
      React.createElement(Native.View, null, children, footer ?? null),
    ListRow: ({ title, subtitle, onPress }: { title: string; subtitle?: string; onPress?: () => void }) =>
      React.createElement(Native.Pressable, { accessibilityLabel: `row ${title}`, onPress },
        React.createElement(Native.Text, null, title), subtitle ? React.createElement(Native.Text, null, subtitle) : null),
    Text: ({ children }: { children: ReactNode }) => React.createElement(Native.Text, null, children),
    Button: ({ label, onPress, disabled }: { label: string; onPress?: () => void; disabled?: boolean }) => pressable(label, onPress, disabled),
    PressableScale: ({ children, onPress, accessibilityLabel, disabled }: {
      children: ReactNode; onPress?: () => void; accessibilityLabel?: string; disabled?: boolean;
    }) => React.createElement(Native.Pressable, { onPress, accessibilityLabel, disabled }, children),
    TextField: ({ value, onChangeText, accessibilityLabel }: { value: string; onChangeText: (text: string) => void; accessibilityLabel?: string }) =>
      React.createElement(Native.TextInput, { value, onChangeText, accessibilityLabel }),
  };
});
jest.mock('@/components/chat/markdown/code-block', () => ({ CodeBlock: () => null }));

import { SessionChangesSheet } from '@/components/chat/session-changes-sheet';

const PATCH = '--- a/app.ts\n+++ b/app.ts\n@@ -1,2 +1,2 @@\n keep();\n-const limit = 5;\n+const limit = 50;\n';
const listed = (fingerprint?: string) => ({
  supported: true,
  scope: 'workspace' as const,
  files: [
    { path: 'app.ts', status: 'modified', additions: 1, deletions: 1, patch: PATCH, ...(fingerprint ? { fingerprint } : {}) },
    { path: 'b.ts', status: 'added', additions: 1, deletions: 0, patch: '@@ -0,0 +1 @@\n+b();\n' },
  ],
});

let renderer: ReactTestRenderer;
async function settle() {
  for (let index = 0; index < 6; index += 1) await act(async () => { await Promise.resolve(); });
}
async function mount(props: Record<string, unknown>) {
  await act(async () => {
    renderer = create(createElement(SessionChangesSheet, { visible: true, sessionId: 's1', onClose: jest.fn(), ...props } as never));
  });
  await settle();
}
const text = () => renderer.root.findAllByType(RNText).map((node) => String(node.props.children)).join('\n');
const byLabel = (label: string | RegExp): ReactTestInstance => {
  const found = renderer.root.findAll((node) => typeof node.props.onPress === 'function'
    && typeof node.props.accessibilityLabel === 'string'
    && (typeof label === 'string' ? node.props.accessibilityLabel === label : label.test(node.props.accessibilityLabel)));
  if (!found[0]) throw new Error(`nothing called ${label}`);
  return found[0];
};
const press = async (label: string | RegExp) => { await act(async () => { await byLabel(label).props.onPress(); }); await settle(); };
const type = async (label: RegExp, words: string) => {
  const field = renderer.root.findAll((node) => node.props.accessibilityLabel !== undefined
    && label.test(String(node.props.accessibilityLabel)) && typeof node.props.onChangeText === 'function')[0];
  await act(async () => { field.props.onChangeText(words); });
};

test('comments on two files go to the agent as one message, and the sheet closes', async () => {
  const onSendComments = jest.fn(async () => true);
  const onClose = jest.fn();
  await mount({ loadChanges: jest.fn(async () => listed()), onSendComments, onClose });
  expect(text()).toContain('Tap a line to comment on it.');

  await press(/^Line 2, added: const limit = 50;/);
  await type(/^Comment on line 2/, 'Make the limit a setting.');
  await press('Add comment');
  expect(text()).toContain('1 comment');

  await press('row b.ts');
  await press(/^Line 1, added: b\(\);/);
  await type(/^Comment on line 1/, 'Name this.');
  await press('Add comment');

  await press('Send 2 comments');
  expect(onSendComments).toHaveBeenCalledWith([
    'I read your changes. Please act on these comments:',
    '',
    '1. app.ts, line 2 (added): `const limit = 50;`',
    '   Make the limit a setting.',
    '2. b.ts, line 1 (added): `b();`',
    '   Name this.',
  ].join('\n'));
  expect(onClose).toHaveBeenCalled();
});

test('comments the chat did not take stay on the sheet', async () => {
  const onSendComments = jest.fn(async () => false);
  await mount({ loadChanges: jest.fn(async () => listed()), onSendComments });
  await press(/^Line 1, unchanged: keep\(\);/);
  await type(/^Comment on line 1/, 'Why?');
  await press('Add comment');
  await press('Send 1 comment');
  expect(text()).toContain('The comments weren’t sent. They are still here.');
  expect(text()).toContain('Send 1 comment');
});

test('a file is discarded only after the confirmation, and can be brought back', async () => {
  let fingerprinted = true;
  const loadChanges = jest.fn(async () => (fingerprinted ? listed('f'.repeat(64)) : listed()));
  const onDiscard = jest.fn(async () => ({ copyId: 'copy-1' }));
  const onRestore = jest.fn(async () => undefined);
  await mount({ loadChanges, onSendComments: jest.fn(), onDiscard, onRestore });

  await press('Discard changes to this file');
  expect(onDiscard).not.toHaveBeenCalled();
  expect(text()).toContain('Discard the changes to app.ts? It goes back to its last commit. A copy is kept on your PC for 7 days');
  await press('Discard');
  expect(onDiscard).toHaveBeenCalledWith('s1', expect.objectContaining({ path: 'app.ts', fingerprint: 'f'.repeat(64) }));
  expect(loadChanges).toHaveBeenCalledTimes(2);
  expect(text()).toContain('Discarded app.ts. A copy is kept on your PC.');

  await press('Bring it back');
  expect(onRestore).toHaveBeenCalledWith('s1', 'copy-1');
  expect(loadChanges).toHaveBeenCalledTimes(3);
  expect(text()).not.toContain('Discarded app.ts.');

  // A file the Gate gave no fingerprint for offers no Discard.
  fingerprinted = false;
  await mount({ loadChanges, onDiscard, onRestore });
  expect(() => byLabel('Discard changes to this file')).toThrow();
});

test('a refused discard says the Gate’s reason and keeps the file listed', async () => {
  const onDiscard = jest.fn(async () => { throw new Error('The file changed since it was shown. Open Changes again.'); });
  await mount({ loadChanges: jest.fn(async () => listed('f'.repeat(64))), onDiscard });
  await press('Discard changes to this file');
  await press('Discard');
  expect(text()).toContain('The file changed since it was shown. Open Changes again.');
  expect(text()).not.toContain('Discarded app.ts');
});

test('the discard confirmation is scrolled into view under a long diff', async () => {
  await mount({ loadChanges: jest.fn(async () => listed('f'.repeat(64))), onDiscard: jest.fn() });
  const sheet = renderer.root.findByType(ScrollView).instance as { scrollToEnd: jest.Mock };
  sheet.scrollToEnd = jest.fn();
  await press('Discard changes to this file');
  const box = renderer.root.findAll((node) => typeof node.type === 'string' && typeof node.props.onLayout === 'function');
  expect(box).toHaveLength(1);
  await act(async () => { box[0].props.onLayout(); });
  expect(sheet.scrollToEnd).toHaveBeenCalled();
});
