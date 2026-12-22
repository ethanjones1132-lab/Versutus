import * as Notifications from 'expo-notifications';

import { subscribeToApprovalPushes } from '@/context/approval-push';
import {
  buildAnswer,
  parseQuestions,
  type AgentQuestion,
  type QuestionAnswer,
  type QuestionDraft,
} from '@/lib/gateway/questions';

jest.mock('expo-notifications', () => ({
  addNotificationReceivedListener: jest.fn(),
}));

const WIRE_QUESTION = {
  questionId: 'q-1',
  backendId: 'opencode-local',
  environmentId: 'opencode-local',
  botId: 'scout',
  sessionId: 'ses-1',
  title: 'Questions',
  createdAt: '2026-12-22T10:00:00.000Z',
  deadlineAt: '2026-12-22T10:25:00.000Z',
  prompts: [
    {
      key: 'q0',
      header: 'Colour',
      text: 'Which colour do you want?',
      mode: 'single',
      allowCustom: true,
      options: [
        { label: 'Red', description: 'Red' },
        { label: 'Blue', description: 'Blue' },
      ],
    },
    {
      key: 'q1',
      header: 'Extras',
      text: 'Pick any extras.',
      mode: 'multiple',
      allowCustom: true,
      options: [
        { label: 'A', description: 'Alpha' },
        { label: 'B', description: 'Beta' },
      ],
    },
    {
      key: 'q2',
      header: 'Note',
      text: 'Anything else?',
      mode: 'text',
      allowCustom: false,
      options: [],
    },
  ],
};

function parsedQuestion(): AgentQuestion {
  return parseQuestions({ questions: [WIRE_QUESTION] })[0];
}

describe('parseQuestions', () => {
  test('parses valid single, multiple and text prompts', () => {
    const questions = parseQuestions({ questions: [WIRE_QUESTION] });

    expect(questions).toEqual([
      {
        questionId: 'q-1',
        backendId: 'opencode-local',
        environmentId: 'opencode-local',
        botId: 'scout',
        sessionId: 'ses-1',
        title: 'Questions',
        createdAt: '2026-12-22T10:00:00.000Z',
        deadlineAt: '2026-12-22T10:25:00.000Z',
        prompts: [
          {
            key: 'q0',
            header: 'Colour',
            text: 'Which colour do you want?',
            mode: 'single',
            allowCustom: true,
            options: [
              { label: 'Red', description: 'Red' },
              { label: 'Blue', description: 'Blue' },
            ],
          },
          {
            key: 'q1',
            header: 'Extras',
            text: 'Pick any extras.',
            mode: 'multiple',
            allowCustom: true,
            options: [
              { label: 'A', description: 'Alpha' },
              { label: 'B', description: 'Beta' },
            ],
          },
          {
            key: 'q2',
            header: 'Note',
            text: 'Anything else?',
            mode: 'text',
            allowCustom: false,
            options: [],
          },
        ],
      },
    ]);
  });

  test('drops prompts with an unknown mode, and a row left with no prompts', () => {
    const withBadMode = {
      ...WIRE_QUESTION,
      questionId: 'q-2',
      prompts: [
        WIRE_QUESTION.prompts[0],
        { ...WIRE_QUESTION.prompts[0], key: 'q9', mode: 'checkboxes' },
      ],
    };
    const onlyBadMode = {
      ...WIRE_QUESTION,
      questionId: 'q-3',
      prompts: [{ ...WIRE_QUESTION.prompts[0], mode: 'checkboxes' }],
    };

    const questions = parseQuestions({ questions: [withBadMode, onlyBadMode] });

    expect(questions.map((question) => question.questionId)).toEqual(['q-2']);
    expect(questions[0].prompts.map((prompt) => prompt.key)).toEqual(['q0']);
  });

  test('drops a row without a session id', () => {
    const noSession = { ...WIRE_QUESTION, sessionId: undefined };

    expect(parseQuestions({ questions: [noSession] })).toEqual([]);
  });

  test('non-array input gives []', () => {
    expect(parseQuestions(undefined)).toEqual([]);
    expect(parseQuestions(null)).toEqual([]);
    expect(parseQuestions('questions')).toEqual([]);
    expect(parseQuestions(42)).toEqual([]);
    expect(parseQuestions({ questions: 'not-an-array' })).toEqual([]);
  });
});

describe('buildAnswer', () => {
  function draft(overrides: Partial<QuestionDraft> = {}): QuestionDraft {
    return {
      q0: { selected: ['Red'], typed: '' },
      q1: { selected: ['A'], typed: '' },
      q2: { selected: [], typed: 'All set' },
      ...overrides,
    };
  }

  test('is null until every prompt is answered validly', () => {
    const question = parsedQuestion();
    const partial = draft();
    delete partial.q2;

    expect(buildAnswer(question, partial)).toBeNull();
    expect(buildAnswer(question, draft({ q2: { selected: [], typed: '   ' } }))).toBeNull();
    expect(buildAnswer(question, draft())).toEqual({
      q0: 'Red',
      q1: ['A'],
      q2: 'All set',
    });
  });

  test('refuses a typed single answer when allowCustom is false', () => {
    const question = parsedQuestion();
    question.prompts[0] = { ...question.prompts[0], allowCustom: false };

    expect(
      buildAnswer(
        question,
        draft({ q0: { selected: [], typed: 'Green' } }),
      ),
    ).toBeNull();
  });

  test('allows a typed single answer when allowCustom is true', () => {
    const question = parsedQuestion();

    const answer: QuestionAnswer | null = buildAnswer(
      question,
      draft({ q0: { selected: [], typed: 'Green' } }),
    );

    expect(answer).toEqual({ q0: 'Green', q1: ['A'], q2: 'All set' });
  });

  test('multiple keeps the selected labels plus one typed answer', () => {
    const question = parsedQuestion();

    expect(
      buildAnswer(
        question,
        draft({
          q1: { selected: ['A', 'B'], typed: 'Something else' },
        }),
      ),
    ).toEqual({
      q0: 'Red',
      q1: ['A', 'B', 'Something else'],
      q2: 'All set',
    });
  });

  test('refuses an empty multiple answer', () => {
    const question = parsedQuestion();

    expect(
      buildAnswer(question, draft({ q1: { selected: [], typed: '' } })),
    ).toBeNull();
  });
});

describe('approval push listener', () => {
  function deliver(data: Record<string, unknown>): void {
    const listener = jest.mocked(Notifications.addNotificationReceivedListener).mock.calls.at(-1)?.[0];
    listener?.({ request: { content: { data } } } as never);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(Notifications.addNotificationReceivedListener).mockImplementation((() => ({
      remove: jest.fn(),
    })) as unknown as typeof Notifications.addNotificationReceivedListener);
  });

  test('a question push refreshes questions only', () => {
    const onApproval = jest.fn();
    const onQuestion = jest.fn();
    const unsubscribe = subscribeToApprovalPushes(onApproval, onQuestion);

    deliver({
      kind: 'question',
      questionId: 'q-1',
      sessionId: 'ses-1',
      botId: 'scout',
    });

    expect(onQuestion).toHaveBeenCalledTimes(1);
    expect(onApproval).not.toHaveBeenCalled();
    unsubscribe();
  });

  test('an approval push still refreshes approvals only', () => {
    const onApproval = jest.fn();
    const onQuestion = jest.fn();
    const unsubscribe = subscribeToApprovalPushes(onApproval, onQuestion);

    deliver({ kind: 'approval', runId: 'run-7', gatewayKey: 'gw-1' });

    expect(onApproval).toHaveBeenCalledTimes(1);
    expect(onQuestion).not.toHaveBeenCalled();
    unsubscribe();
  });
});
