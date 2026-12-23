import { createElement, type ElementType } from 'react';
import { Dimensions, ScrollView, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { QuestionCard, QuestionDock } from '@/components/chat/question-card';
import { questionHeading, type AgentQuestion, type QuestionAnswer } from '@/lib/gateway/questions';
import { hexAlpha } from '@/lib/stage/composer-light';

jest.mock('react-native-reanimated', () => ({
  Easing: {
    bezier: () => (value: number) => value,
    elastic: () => (value: number) => value,
  },
}));

jest.mock('@/components/ui', () => ({
  Button: 'Button',
  Card: 'Card',
  Icon: 'Icon',
  PressableScale: 'PressableScale',
  Text: 'Text',
  TextField: 'TextField',
}));

const BUTTON = 'Button' as ElementType;
const PRESSABLE = 'PressableScale' as ElementType;
const TEXT_FIELD = 'TextField' as ElementType;

const SINGLE_QUESTION: AgentQuestion = {
  questionId: 'q-1',
  sessionId: 'ses-1',
  title: 'Questions',
  prompts: [
    {
      key: 'q0',
      header: 'Colour',
      text: 'Which colour do you want?',
      mode: 'single',
      allowCustom: false,
      options: [
        { label: 'Red', description: 'Red' },
        { label: 'Blue', description: 'Blue' },
      ],
    },
  ],
};

const MULTIPLE_QUESTION: AgentQuestion = {
  questionId: 'q-2',
  sessionId: 'ses-1',
  title: 'Questions',
  prompts: [
    {
      key: 'q1',
      header: 'Extras',
      text: 'Pick any extras.',
      mode: 'multiple',
      allowCustom: false,
      options: [
        { label: 'A', description: 'Alpha' },
        { label: 'B', description: 'Beta' },
        { label: 'C', description: 'Charlie' },
      ],
    },
  ],
};

const TEXT_QUESTION: AgentQuestion = {
  questionId: 'q-3',
  sessionId: 'ses-1',
  title: 'Questions',
  prompts: [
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

const CUSTOM_SINGLE_QUESTION: AgentQuestion = {
  questionId: 'q-4',
  sessionId: 'ses-1',
  title: 'Questions',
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
  ],
};

let renderer: ReactTestRenderer | null = null;

async function mount(
  question: AgentQuestion,
  onAnswer: (answer: QuestionAnswer) => Promise<void> | void = jest.fn(async () => undefined),
  onDecline: () => Promise<void> | void = jest.fn(async () => undefined),
): Promise<ReactTestRenderer> {
  await act(async () => {
    renderer = create(
      createElement(QuestionCard, {
        question,
        onAnswer,
        onDecline,
      }),
    );
  });
  return renderer!;
}

afterEach(async () => {
  if (renderer) {
    const doomed = renderer;
    renderer = null;
    await act(async () => {
      doomed.unmount();
    });
  }
});

function submitButton(tree: ReactTestRenderer) {
  return tree.root.find(
    (node) => node.type === BUTTON && (node.props as { label?: string }).label === 'Submit',
  );
}

function declineButton(tree: ReactTestRenderer) {
  return tree.root.find(
    (node) => node.type === BUTTON && (node.props as { label?: string }).label === 'Decline',
  );
}

function optionRow(tree: ReactTestRenderer, label: string) {
  return tree.root.find(
    (node) =>
      node.type === PRESSABLE
      && (node.props as { accessibilityLabel?: string }).accessibilityLabel === label,
  );
}

function textsIn(tree: ReactTestRenderer): string[] {
  return tree.root
    .findAll((node) => typeof node.type === 'string')
    .flatMap((node) => {
      const children = (node.props as { children?: unknown }).children;
      if (typeof children === 'string') return [children];
      if (Array.isArray(children)) return children.filter((child): child is string => typeof child === 'string');
      return [];
    });
}

describe('QuestionCard', () => {
  test('nothing is selected on first render and Submit is disabled', async () => {
    const tree = await mount(SINGLE_QUESTION);

    expect(textsIn(tree)).toContain('Questions');
    expect(textsIn(tree)).toContain('Which colour do you want?');
    expect(optionRow(tree, 'Red').props.accessibilityState).toMatchObject({ checked: false });
    expect(optionRow(tree, 'Blue').props.accessibilityState).toMatchObject({ checked: false });
    expect(submitButton(tree).props.disabled).toBe(true);
  });

  test('picking Blue then Submit calls onAnswer({q0:"Blue"}) once', async () => {
    const onAnswer = jest.fn(async () => undefined);
    const tree = await mount(SINGLE_QUESTION, onAnswer);

    await act(async () => {
      optionRow(tree, 'Blue').props.onPress();
    });
    expect(optionRow(tree, 'Blue').props.accessibilityState).toMatchObject({ checked: true });
    expect(submitButton(tree).props.disabled).toBe(false);

    await act(async () => {
      await submitButton(tree).props.onPress();
    });

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ q0: 'Blue' });
  });

  test('multiple sends the selected array', async () => {
    const onAnswer = jest.fn(async () => undefined);
    const tree = await mount(MULTIPLE_QUESTION, onAnswer);

    await act(async () => {
      optionRow(tree, 'A').props.onPress();
    });
    await act(async () => {
      optionRow(tree, 'C').props.onPress();
    });
    expect(optionRow(tree, 'A').props.accessibilityState).toMatchObject({ checked: true });
    expect(optionRow(tree, 'B').props.accessibilityState).toMatchObject({ checked: false });
    expect(optionRow(tree, 'C').props.accessibilityState).toMatchObject({ checked: true });

    await act(async () => {
      await submitButton(tree).props.onPress();
    });

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ q1: ['A', 'C'] });
  });

  test('a typed answer sends the typed text', async () => {
    const onAnswer = jest.fn(async () => undefined);
    const tree = await mount(TEXT_QUESTION, onAnswer);

    await act(async () => {
      tree.root.findByType(TEXT_FIELD).props.onChangeText('All set');
    });
    expect(submitButton(tree).props.disabled).toBe(false);

    await act(async () => {
      await submitButton(tree).props.onPress();
    });

    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer).toHaveBeenCalledWith({ q2: 'All set' });
  });

  test('choosing an option clears the typed value in single and typing clears the option', async () => {
    const onAnswer = jest.fn(async () => undefined);
    const tree = await mount(CUSTOM_SINGLE_QUESTION, onAnswer);

    await act(async () => {
      optionRow(tree, 'Blue').props.onPress();
    });
    await act(async () => {
      tree.root.findByType(TEXT_FIELD).props.onChangeText('Green');
    });

    expect(optionRow(tree, 'Blue').props.accessibilityState).toMatchObject({ checked: false });
    await act(async () => {
      await submitButton(tree).props.onPress();
    });
    expect(onAnswer).toHaveBeenLastCalledWith({ q0: 'Green' });

    await act(async () => {
      optionRow(tree, 'Red').props.onPress();
    });
    expect(tree.root.findByType(TEXT_FIELD).props.value).toBe('');
    await act(async () => {
      await submitButton(tree).props.onPress();
    });
    expect(onAnswer).toHaveBeenLastCalledWith({ q0: 'Red' });
  });

  test('Decline calls onDecline', async () => {
    const onDecline = jest.fn(async () => undefined);
    const tree = await mount(SINGLE_QUESTION, undefined, onDecline);

    await act(async () => {
      await declineButton(tree).props.onPress();
    });

    expect(onDecline).toHaveBeenCalledTimes(1);
  });

  test('an onAnswer rejection shows its message and re-enables Submit', async () => {
    const onAnswer = jest.fn(async () => {
      throw new Error('The Gate refused this answer.');
    });
    const tree = await mount(SINGLE_QUESTION, onAnswer);

    await act(async () => {
      optionRow(tree, 'Blue').props.onPress();
    });
    await act(async () => {
      await submitButton(tree).props.onPress();
    });

    expect(textsIn(tree)).toContain('The Gate refused this answer.');
    expect(submitButton(tree).props.disabled).toBe(false);
  });
});

describe('QuestionDock', () => {
  test('keeps a long question inside the screen and lets one tap submit with the keyboard open', async () => {
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(createElement(QuestionDock, null, createElement(QuestionCard, {
        question: SINGLE_QUESTION,
        onAnswer: jest.fn(),
        onDecline: jest.fn(),
      })));
    });
    const scroller = tree.root.findByType(ScrollView);
    expect(scroller.props.keyboardShouldPersistTaps).toBe('handled');
    const maxHeight = StyleSheet.flatten(scroller.props.style).maxHeight;
    expect(maxHeight).toBeGreaterThan(0);
    expect(maxHeight).toBeLessThan(Dimensions.get('window').height);
  });
});

describe('QuestionCard bare, inside a card that already asks', () => {
  const tone = { from: '#8b7cff', to: '#4a3fb0' };
  const bare = async (question: AgentQuestion) => {
    await act(async () => {
      renderer = create(
        createElement(QuestionCard, { question, onAnswer: jest.fn(), onDecline: jest.fn(), bare: { tone } }),
      );
    });
    return renderer!;
  };
  const style = (node: { props: unknown }) =>
    StyleSheet.flatten((node.props as { style: Parameters<typeof StyleSheet.flatten>[0] }).style) as Record<string, unknown>;

  test('no card and no title; Submit comes first, in the Bot colour', async () => {
    const tree = await bare(SINGLE_QUESTION);
    expect(tree.root.findAll((node) => node.type === ('Card' as ElementType))).toHaveLength(0);
    expect(textsIn(tree)).not.toContain('Questions');
    expect(textsIn(tree)).toContain('Which colour do you want?');
    const buttons = tree.root.findAll((node) => node.type === BUTTON).map((node) => node.props);
    expect(buttons.map((props) => props.label)).toEqual(['Submit', 'Decline']);
    expect(buttons[0].colors).toEqual({ fill: tone.from, ink: expect.any(String) });
  });

  test('the only prompt of an untitled question is not said twice', async () => {
    const tree = await bare({ ...SINGLE_QUESTION, title: '' });
    expect(textsIn(tree)).not.toContain('Which colour do you want?');
    expect(questionHeading({ ...SINGLE_QUESTION, title: '' })).toBe('Which colour do you want?');
    expect(questionHeading({ ...SINGLE_QUESTION, title: ' ', prompts: [...SINGLE_QUESTION.prompts, ...TEXT_QUESTION.prompts] })).toBe(
      'A few questions',
    );
  });

  test('choosing an option lights it without changing its size', async () => {
    const tree = await bare(CUSTOM_SINGLE_QUESTION);
    const before = style(optionRow(tree, 'Blue'));
    await act(async () => {
      optionRow(tree, 'Blue').props.onPress();
    });
    const after = style(optionRow(tree, 'Blue'));
    expect(before).toMatchObject({ minHeight: 48, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.06)', borderColor: 'transparent' });
    expect(after).toMatchObject({ borderColor: tone.from, backgroundColor: hexAlpha(tone.from, 0.22), borderWidth: 1.5 });
    expect(before.borderWidth).toBe(1.5);
    expect(style(tree.root.find((node) => node.type === TEXT_FIELD))).toMatchObject({
      backgroundColor: 'rgba(255,255,255,0.06)',
      borderRadius: 16,
    });
  });
});

test('an answer that never reached the PC says so plainly', async () => {
  const tree = await mount(SINGLE_QUESTION, jest.fn(async () => {
    throw new TypeError('Network request failed');
  }));
  await act(async () => {
    optionRow(tree, 'Blue').props.onPress();
  });
  await act(async () => {
    await submitButton(tree).props.onPress();
  });
  expect(textsIn(tree)).toContain('Your PC did not answer.');
  expect(textsIn(tree).join(' ')).not.toContain('Network request failed');
});
