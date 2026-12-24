import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { WorkflowBuilder } from '@/components/tools/workflow-builder';

// tokens.ts only needs Easing for its motion curves.
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: jest.fn(async () => {}) } }));
jest.mock('@/components/ui', () => ({ Text: 'Text', TextField: 'TextField', Icon: 'Icon' }));
jest.mock('@/components/tools/bot-pick', () => ({ BotPick: 'BotPick' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));

const pressables = (view: ReactTestRenderer, label: string) =>
  view.root.findAll((node) => typeof node.props.onPress === 'function' && node.props.accessibilityLabel === label);
const press = (view: ReactTestRenderer, label: string, i = 0) =>
  act(async () => {
    await pressables(view, label)[i].props.onPress();
  });
const fields = (view: ReactTestRenderer) => view.root.findAllByType('TextField' as ElementType);
const edit = (view: ReactTestRenderer, index: number, text: string) =>
  act(() => {
    fields(view)[index].props.onChangeText(text);
  });
const said = (view: ReactTestRenderer) =>
  view.root.findAllByType('Text' as ElementType).map((t) => String(t.props.children));

test('Save needs a unique name and steps, editor reorders and caps at eight', async () => {
  let view!: ReactTestRenderer;
  const save = jest.fn();
  await act(async () => {
    view = create(
      createElement(WorkflowBuilder, {
        bots: [],
        workflows: [{ id: 'w', name: 'Taken', steps: [{ id: 's', prompt: 'test' }] }],
        onSave: save,
      }),
    );
  });
  const disabled = (label: string) => pressables(view, label)[0].props.disabled;
  // An untouched form has nothing wrong with it: the button says what comes next.
  const warnings = () => view.root.findAll((n) => n.props.color === 'statusDisconnected');
  expect(warnings()).toHaveLength(0);
  expect(disabled('Name it to save')).toBeTruthy();
  await edit(view, 0, 'Fresh');
  expect(disabled('Say what each step does')).toBeTruthy();
  await edit(view, 0, 'taken');
  expect(warnings().length).toBeGreaterThan(0);
  await edit(view, 1, 'first');
  expect(disabled('Save')).toBeTruthy();
  await edit(view, 0, 'Name');
  await press(view, 'Add a step');
  await edit(view, 2, 'second');
  // Only the step being edited offers its controls.
  expect(pressables(view, 'Move step down')).toHaveLength(1);
  act(() => fields(view)[1].props.onFocus());
  await press(view, 'Move step down');
  await press(view, 'Save');
  expect(save.mock.calls[0][0].steps.map((s: { prompt: string }) => s.prompt)).toEqual(['second', 'first']);
  for (let i = 2; i < 8; i++) await press(view, 'Add a step');
  expect(disabled('Add a step')).toBeTruthy();
  await act(async () => view.unmount());
});

const sampleBots = [
  { id: 'b1', displayName: 'Scout', routable: true },
  { id: 'b2', displayName: 'Curator', routable: true },
];

test('a step’s stone opens the Bot tiles for that step only, and reordering keeps the pick', async () => {
  let view!: ReactTestRenderer;
  const save = jest.fn();
  await act(async () => {
    view = create(
      createElement(WorkflowBuilder, { bots: sampleBots, front: sampleBots[0], workflows: [], onSave: save }),
    );
  });
  const tiles = () => view.root.findAllByType('BotPick' as ElementType);
  expect(said(view).some((t) => t.includes('{{input}}'))).toBe(true);
  expect(tiles()).toHaveLength(0);
  await edit(view, 0, 'Handoff');
  await edit(view, 1, 'First job');
  await press(view, 'Step 1 Bot: Scout');
  expect(tiles()).toHaveLength(1);
  expect(tiles()[0].props.bots.map((b: { displayName: string }) => b.displayName)).toEqual([
    'Default Bot',
    'Scout',
    'Curator',
  ]);
  expect(tiles()[0].props.selected).toEqual(['']);
  await act(async () => tiles()[0].props.onPress('b2'));
  expect(tiles()).toHaveLength(0);
  expect(pressables(view, 'Step 1 Bot: Curator')).toHaveLength(1);
  await press(view, 'Add a step');
  await edit(view, 2, 'Second job');
  act(() => fields(view)[1].props.onFocus());
  await press(view, 'Move step down');
  await press(view, 'Save');
  expect(
    save.mock.calls[0][0].steps.map((s: { prompt: string; botId?: string }) => ({
      prompt: s.prompt,
      botId: s.botId,
    })),
  ).toEqual([
    { prompt: 'Second job', botId: undefined },
    { prompt: 'First job', botId: 'b2' },
  ]);
  await act(async () => view.unmount());
});

test('editing keeps the workflow id, allows removing a step and reports a failed save', async () => {
  let view!: ReactTestRenderer;
  const save = jest.fn(async (_workflow: unknown) => {
    throw new Error('Could not read saved workflows.');
  });
  const initial = {
    id: 'w1',
    name: 'Ship',
    steps: [
      { id: 's1', prompt: 'One' },
      { id: 's2', prompt: 'Two' },
    ],
  };
  await act(async () => {
    view = create(
      createElement(WorkflowBuilder, { bots: sampleBots, workflows: [initial], initial, onSave: save }),
    );
  });
  expect(fields(view)[0].props.value).toBe('Ship');
  act(() => fields(view)[2].props.onFocus());
  await press(view, 'Remove step');
  await press(view, 'Save');
  expect(save.mock.calls[0][0]).toEqual({ id: 'w1', name: 'Ship', steps: [{ id: 's1', prompt: 'One' }] });
  expect(said(view)).toContain('Could not read saved workflows.');
  await act(async () => view.unmount());
});

test('the help line says a question in an answer is passed on', () => {
  const source = jest.requireActual<typeof import('node:fs')>('node:fs').readFileSync('src/components/tools/workflow-builder.tsx', 'utf8');
  expect(source).toContain('A Bot that asks a question in its answer passes it on.');
});
