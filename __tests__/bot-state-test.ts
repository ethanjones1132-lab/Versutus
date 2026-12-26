import { botStates, inlineOptions, waitingQueue } from '@/lib/activity/bot-state';
import type { ActivityRun } from '@/lib/gateway/runs';
import type { ApprovalRow } from '@/lib/gateway/approvals';
import type { PublicBot } from '@/lib/gateway/bots';
import type { AgentQuestion, QuestionPrompt } from '@/lib/gateway/questions';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const bot = (id: string, patch: Partial<PublicBot> = {}): PublicBot => ({ id, displayName: id, routable: true, ...patch });
const run = (patch: Partial<ActivityRun>): ActivityRun =>
  ({ id: 'r1', prompt: 'Tidy the notes', status: 'running', startedAt: 1000, events: [], ...patch }) as ActivityRun;
const prompt = (labels: string[], patch: Partial<QuestionPrompt> = {}): QuestionPrompt => ({
  key: 'k',
  header: '',
  text: 'Run the tests before I commit?',
  mode: 'single',
  allowCustom: false,
  options: labels.map((label) => ({ label, description: '' })),
  ...patch,
});
const question = (prompts: QuestionPrompt[], patch: Partial<AgentQuestion> = {}): AgentQuestion => ({
  questionId: 'q1',
  sessionId: 's1',
  title: '',
  prompts,
  ...patch,
});
const approval = (patch: Partial<ApprovalRow>): ApprovalRow => ({ approvalId: 'a1', cls: 'unknown', ...patch }) as ApprovalRow;
const nothing = { runs: [], turns: [], questions: [], approvals: [] };

test('waiting outranks working, and an unattributed run changes no Bot', () => {
  const states = botStates({
    ...nothing,
    bots: [bot('a'), bot('b')],
    runs: [run({ botId: 'a' }), run({ id: 'r2', botId: undefined })],
    questions: [question([prompt(['Yes', 'No'])], { botId: 'a' })],
  });
  expect(states.get('a')).toEqual({ kind: 'waiting' });
  expect(states.get('b')).toEqual({ kind: 'ready' });
});

test('an approval, or a run waiting for one, is waiting on you', () => {
  const states = botStates({
    ...nothing,
    bots: [bot('a'), bot('b')],
    runs: [run({ botId: 'b', status: 'waiting-approval' })],
    approvals: [approval({ botId: 'a' })],
  });
  expect([...states.values()]).toEqual([{ kind: 'waiting' }, { kind: 'waiting' }]);
});

test('working says what and since when; a reply in progress counts', () => {
  const states = botStates({
    ...nothing,
    bots: [bot('a'), bot('b')],
    runs: [run({ botId: 'a' })],
    turns: [{ turnId: 't', botId: 'b', status: 'running', startedAt: 2000 }],
  });
  expect(states.get('a')).toEqual({ kind: 'working', label: 'Tidy the notes', since: 1000 });
  expect(states.get('b')).toEqual({ kind: 'working', label: 'Replying to you', since: 2000 });
});

test('finished is the latest real end, and a Bot that cannot route needs setup', () => {
  const states = botStates({
    ...nothing,
    bots: [bot('a'), bot('b', { routable: false })],
    runs: [run({ botId: 'a', status: 'complete', finishedAt: 5000 })],
    turns: [
      { turnId: 't', botId: 'a', status: 'done', startedAt: 6000, finishedAt: 7000 },
      { turnId: 'u', botId: 'a', status: 'done', startedAt: 9000 },
    ],
  });
  expect(states.get('a')).toEqual({ kind: 'finished', at: 7000 });
  expect(states.get('b')).toEqual({ kind: 'setup' });
});

test('the longest wait comes first, questions and approvals together', () => {
  const queue = waitingQueue(
    [
      question([prompt(['Yes'])], { questionId: 'late', createdAt: '2026-12-23T10:05:00Z' }),
      question([prompt(['Yes'])], { questionId: 'undated' }),
    ],
    [approval({ approvalId: 'early', botId: 'a', summary: 'Delete the build folder', createdAt: '2026-12-23T10:00:00Z' })],
  );
  expect(queue.map((item) => item.id)).toEqual(['early', 'late', 'undated']);
  expect(queue[0]).toMatchObject({ kind: 'approval', botId: 'a', text: 'Delete the build folder' });
  expect(queue[1]).toMatchObject({ kind: 'question', text: 'Run the tests before I commit?' });
});

test('one choice with up to three options answers in place; anything else opens the card', () => {
  expect(inlineOptions(question([prompt(['a', 'b', 'c'])]))).toHaveLength(3);
  expect(inlineOptions(question([prompt(['a', 'b', 'c', 'd'])]))).toBeNull();
  expect(inlineOptions(question([prompt([], { mode: 'text' })]))).toBeNull();
  expect(inlineOptions(question([prompt(['a', 'b'], { mode: 'multiple' })]))).toBeNull();
  expect(inlineOptions(question([prompt(['a']), prompt(['b'], { key: 'k2' })]))).toBeNull();
  expect(inlineOptions(question([prompt([])]))).toBeNull();
});

test('no Hermes Bot reads Ready, Finished or Working while it is down', () => {
  const bots = [bot('a'), bot('b'), bot('c'), bot('d'), bot('codex', { runtime: 'codex' })];
  const states = botStates({
    ...nothing, bots,
    runs: [run({ botId: 'a' }), run({ botId: 'b', status: 'complete', finishedAt: 5000 })],
    questions: [question([prompt(['Yes'])], { botId: 'd' })],
    hermesFor: (one: PublicBot) => one.runtime === 'codex' ? undefined : { id: 'h', label: 'Hermes', state: 'down', due: 0, wontStart: false },
  });
  expect([...states.values()]).toEqual([{ kind: 'down', starting: false }, { kind: 'down', starting: false }, { kind: 'down', starting: false }, { kind: 'waiting' }, { kind: 'ready' }]);
});
