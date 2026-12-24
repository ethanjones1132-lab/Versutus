// The prose of a reply: serif headings, open rows for number tables, code to
// the screen's edges.

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/components/ui', () => ({ Divider: 'Divider' }));
jest.mock('@/components/chat/markdown/code-block', () => ({ CodeBlock: 'CodeBlock' }));
jest.mock('@/components/chat/markdown/markdown-image', () => ({ MarkdownImage: 'MarkdownImage' }));

import { createElement } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { FontFamily } from '@/constants/tokens';

function render(text: string, reply: boolean): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(MarkdownText, { text, reply }));
  });
  return renderer;
}
const table = '| Item | Cost |\n|---|---|\n| Paper | $268.40 |\n| Total | $412.60 |';
const openRows = (r: ReactTestRenderer) => r.root.findAll((n) => n.props.testID === 'open-row' && typeof n.type === 'string');

test('a two-column number table is open rows, without a sideways scroll', () => {
  const r = render(table, true);
  expect(openRows(r)).toHaveLength(2);
  expect(openRows(r).map((n) => n.props.accessibilityLabel)).toEqual(['Paper, $268.40', 'Total, $412.60']);
  expect(r.root.findAllByType(ScrollView)).toHaveLength(0);
});

test('other tables, and tables outside a reply, scroll sideways as before', () => {
  for (const r of [render('| A | B |\n|---|---|\n| x | words |', true), render('| A | B | C |\n|-|-|-|\n|1|2|3|', true), render(table, false)]) {
    expect(openRows(r)).toHaveLength(0);
    expect(r.root.findAllByType(ScrollView)).toHaveLength(1);
  }
});

test('headings are the serif, body is 16.5 on 25.5, and code reaches the edges', () => {
  const r = render('## Total\n\nbody\n\n```ts\nconst a = 1;\n```', true);
  const styles = r.root.findAll((n) => (n.type as unknown) === 'Text').map((n) => StyleSheet.flatten(n.props.style) ?? {});
  expect(styles.some((s) => s.fontFamily === FontFamily.serif && s.fontSize === 27)).toBe(true);
  expect(styles.some((s) => s.fontSize === 16.5 && s.lineHeight === 25.5)).toBe(true);
  const code = r.root.findAll((n) => (n.type as unknown) === 'CodeBlock')[0];
  expect(code.props.bleed).toBe(20);
  expect(render('```ts\na\n```', false).root.findAll((n) => (n.type as unknown) === 'CodeBlock')[0].props.bleed).toBeUndefined();
});

const alphas = (r: ReactTestRenderer) =>
  r.root
    .findAll((n) => (n.type as unknown) === 'Text')
    .map((n) => [n.props.children, /rgba\([^)]*, ([\d.]+)\)/.exec(String(StyleSheet.flatten(n.props.style)?.color))?.[1]])
    .filter(([, alpha]) => alpha);
function live(text: string, fade = true): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(MarkdownText, { text, reply: true, streaming: true, fade }));
  });
  return renderer;
}

test('while live, whole blocks are read as markdown and the last three words are faint', () => {
  const r = live('## Total\n\nIt was your lowest month since July');
  expect(r.root.findAll((n) => n.props.accessibilityRole === 'header').length).toBeGreaterThan(0);
  expect(alphas(r)).toEqual([['month ', '0.72'], ['since ', '0.44'], ['July', '0.2']]);
});

test('nothing is faint in code, or when the fade is off', () => {
  const r = live('Run this:\n\n```ts\nconst a = 1;\n\nconst b = 2;');
  expect(alphas(r)).toEqual([]);
  expect(r.root.findAll((n) => (n.type as unknown) === 'CodeBlock')[0].props.code).toBe('const a = 1;\n\nconst b = 2;');
  expect(alphas(live('one two three', false))).toEqual([]);
});
