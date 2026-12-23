import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { WaitingTray, type WaitingTrayProps } from '@/components/opening/waiting-tray';
import { waitingQueue } from '@/lib/activity/bot-state';
import type { AgentQuestion } from '@/lib/gateway/questions';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => true }));
jest.mock('@/components/ui', () => ({ Text: 'Text', PressableScale: 'PressableScale', Icon: 'Icon', Button: 'Button' }));
jest.mock('@/components/chat/question-card', () => ({ QuestionCard: 'QuestionCard' }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({}) }));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: jest.fn(), light: jest.fn() } }));
jest.mock('@/constants/tokens', () => ({
  Spacing: { half: 2, one: 4, two: 8, three: 16, four: 24 },
  Radius: { full: 999, xxl: 24 },
  FontFamily: {},
}));

const ask = (patch: Partial<AgentQuestion> = {}): AgentQuestion => ({
  questionId: 'q1',
  sessionId: 's1',
  botId: 'coder',
  title: '',
  prompts: [
    {
      key: 'k',
      header: '',
      text: 'Run the tests before I commit?',
      mode: 'single',
      allowCustom: false,
      options: [
        { label: 'Run them', description: '' },
        { label: 'Skip this time', description: '' },
      ],
    },
  ],
  ...patch,
});

let view: ReactTestRenderer;
const props: WaitingTrayProps = {
  items: waitingQueue([ask()], []),
  nameOf: (id) => (id === 'coder' ? 'Coder' : undefined),
  open: true,
  onOpenChange: jest.fn(),
  maxHeight: 300,
  onAnswer: jest.fn(),
  onDecline: jest.fn(),
  onDecide: jest.fn(),
};

async function show(patch: Partial<WaitingTrayProps> = {}) {
  await act(async () => {
    view = create(createElement(WaitingTray, { ...props, ...patch }));
  });
}
function texts(): string {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') out.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object') walk((node as { children?: unknown }).children);
  };
  walk(view.toJSON());
  return out.join('');
}
async function tap(label: string) {
  const target = view.root.findAll(
    (node) => typeof node.type === 'string' && node.props.accessibilityLabel === label && node.props.onPress,
  )[0];
  await act(async () => target.props.onPress());
}

test('says who is waiting, on what, and how many come after', async () => {
  await show({
    open: false,
    items: waitingQueue([ask(), ask({ questionId: 'q2' }), ask({ questionId: 'q3' })], []),
  });
  expect(texts()).toContain('Coder is waiting on you, 2 more after');
  expect(texts()).toContain('Run the tests before I commit?');
  expect(texts()).not.toContain('Run them');
});

test('nothing waiting draws nothing', async () => {
  await show({ items: [] });
  expect(view.toJSON()).toBeNull();
});

test('a work item with no Bot is never given one', async () => {
  await show({ open: false, items: waitingQueue([ask({ botId: undefined })], []) });
  expect(texts()).toContain('An agent is waiting on you');
});

test('one tap answers in place', async () => {
  const onAnswer = jest.fn(async () => undefined);
  await show({ onAnswer });
  await tap('Run them');
  expect(onAnswer).toHaveBeenCalledWith('q1', { k: 'Run them' });
});

test('a failed answer keeps the question and says why', async () => {
  await show({ onAnswer: jest.fn().mockRejectedValue(new Error('The Gate did not answer')) });
  await tap('Run them');
  expect(texts()).toContain('The Gate did not answer');
  expect(texts()).toContain('Run them');
});

test('one question’s failure is not shown under the next', async () => {
  await show({ onAnswer: jest.fn().mockRejectedValue(new Error('The Gate did not answer')) });
  await tap('Run them');
  await act(async () => {
    view.update(createElement(WaitingTray, { ...props, items: waitingQueue([ask({ questionId: 'q2' })], []) }));
  });
  expect(texts()).not.toContain('The Gate did not answer');
});

test('two quick taps send one answer', async () => {
  let done: () => void = () => undefined;
  const onAnswer = jest.fn(() => new Promise<void>((resolve) => (done = resolve)));
  await show({ onAnswer });
  await tap('Run them');
  await tap('Skip this time');
  expect(onAnswer).toHaveBeenCalledTimes(1);
  await act(async () => done());
});

test('a question that needs more than a tap opens the whole card', async () => {
  const question = ask();
  question.prompts[0].mode = 'text';
  await show({ items: waitingQueue([question], []) });
  expect(view.root.findAllByType('QuestionCard' as never)).toHaveLength(1);
});

test('the whole card is one tap away from a short question too', async () => {
  await show();
  await tap('More ways to answer');
  expect(view.root.findAllByType('QuestionCard' as never)).toHaveLength(1);
});

test('an approval is decided here, and a refusal is said in plain words', async () => {
  const onDecide = jest.fn().mockRejectedValue(new Error('Unknown approval "a1"'));
  await show({ onDecide, items: waitingQueue([], [{ approvalId: 'a1', cls: 'unknown', botId: 'coder', summary: 'Delete build' }]) });
  await tap('Approve');
  expect(onDecide).toHaveBeenCalledWith('a1', 'approve');
  expect(texts()).toContain('This request is no longer waiting');
});
