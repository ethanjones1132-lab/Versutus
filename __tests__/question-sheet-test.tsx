// A question asked in a chat: the Bot on the sheet's edge, big choices, one
// question at a time, and closing that answers nothing.

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/components/ui', () => ({
  BaseSheet: 'BaseSheet',
  Button: 'Button',
  Card: 'Card',
  Icon: 'Icon',
  PressableScale: 'PressableScale',
  Text: 'Text',
  TextField: 'TextField',
}));

import { createElement, type ElementType } from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { QuestionSheet } from '@/components/chat/question-card';
import type { AgentQuestion } from '@/lib/gateway/questions';

const prompt = (key: string, text: string, mode: 'single' | 'multiple' | 'text', labels: string[] = []) => ({
  key,
  header: '',
  text,
  mode,
  allowCustom: mode === 'single',
  options: labels.map((label) => ({ label, description: '' })),
});

const question: AgentQuestion = {
  questionId: 'q',
  sessionId: 's',
  title: 'Questions',
  prompts: [
    prompt('lead', 'Which one leads?', 'single', ['Harbor', 'Market']),
    prompt('days', 'Which days?', 'multiple', ['Mon', 'Tue']),
    prompt('note', 'Anything else?', 'text'),
  ],
};

let renderer: ReactTestRenderer;
const onAnswer = jest.fn(async () => undefined);
const onDecline = jest.fn(async () => undefined);
const onClose = jest.fn();

beforeEach(async () => {
  jest.clearAllMocks();
  await act(async () => {
    renderer = create(createElement(QuestionSheet, { visible: true, question, hero: createElement('Hero'), onAnswer, onDecline, onClose }));
  });
});

const sheet = () => renderer.root.findByType('BaseSheet' as ElementType).props;
const labelled = (label: string) =>
  renderer.root.findAll((n) => n.props.accessibilityLabel === label && (n.type as unknown) === 'PressableScale')[0];
const button = (label: string) => renderer.root.findAll((n) => n.props.label === label && (n.type as unknown) === 'Button')[0];
const field = () => renderer.root.findByType('TextField' as ElementType).props;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const press = async (node: { props: Record<string, any> }) => {
  await act(async () => {
    await node.props.onPress();
  });
};

test('asks one at a time with the Bot on the sheet, and sends every answer once', async () => {
  expect(sheet().title).toBe('Which one leads?');
  expect(sheet().note).toBe('1 of 3');
  expect(sheet().hero.type).toBe('Hero');
  expect(StyleSheet.flatten(labelled('Harbor').props.style).minHeight).toBeGreaterThanOrEqual(66);

  await press(labelled('Harbor'));
  expect(sheet().title).toBe('Which days?');
  expect(sheet().note).toBe('2 of 3');
  expect(onAnswer).not.toHaveBeenCalled();

  await press(labelled('Mon'));
  await press(labelled('Tue'));
  expect(labelled('Mon').props.accessibilityState).toEqual({ checked: true });
  await press(button('Next'));

  await act(async () => field().onChangeText('Morning'));
  await press(button('Send'));
  expect(onAnswer).toHaveBeenCalledTimes(1);
  expect(onAnswer).toHaveBeenCalledWith({ lead: 'Harbor', days: ['Mon', 'Tue'], note: 'Morning' });
});

test('your own words answer a choice question', async () => {
  await act(async () => field().onChangeText('The bridge'));
  await press(button('Next'));
  expect(sheet().title).toBe('Which days?');
});

test('closing puts it away without answering or declining', async () => {
  await act(async () => sheet().onClose());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onAnswer).not.toHaveBeenCalled();
  expect(onDecline).not.toHaveBeenCalled();
});

test('a refused answer says why and keeps the sheet', async () => {
  onAnswer.mockRejectedValueOnce(new Error('The Gate said no'));
  await press(labelled('Harbor'));
  await press(labelled('Mon'));
  await press(button('Next'));
  await act(async () => field().onChangeText('x'));
  await press(button('Send'));
  const texts = renderer.root.findAllByType('Text' as ElementType).map((n) => String(n.props.children));
  expect(texts.join(' ')).toContain('The Gate said no');
  expect(sheet().visible).toBe(true);
});
