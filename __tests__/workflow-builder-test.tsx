import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { WorkflowBuilder } from '@/components/tools/workflow-builder';

jest.mock('@/components/ui', () => ({
  Text: 'Text',
  Button: 'Button',
  TextField: 'TextField',
  Chip: 'Chip',
  Card: 'Card',
}));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));

test('Save needs a unique name and steps, editor reorders and caps at eight', async () => {
  let view!: ReactTestRenderer;
  const save = jest.fn();
  await act(async () => {
    view = create(
      createElement(WorkflowBuilder, {
        bots: [],
        workflows: [{ id: 'w', name: 'Taken', steps: [{ id: 's', prompt: 'test' }] }],
        onSave: save,
        onClose: jest.fn(),
      }),
    );
  });
  const buttons = (name: string) =>
    view.root.findAllByType('Button' as ElementType).filter((b) => b.props.label === name);
  const edit = (index: number, text: string) =>
    act(() => {
      view.root.findAllByType('TextField' as ElementType)[index].props.onChangeText(text);
    });
  const press = (label: string, i = 0) =>
    act(() => {
      buttons(label)[i].props.onPress();
    });
  expect(buttons('Save')[0].props.disabled).toBeTruthy();
  await edit(0, 'taken');
  await edit(1, 'first');
  expect(buttons('Save')[0].props.disabled).toBeTruthy();
  await edit(0, 'Name');
  await press('Add step');
  await edit(2, 'second');
  await press('Down');
  await press('Save');
  expect(save.mock.calls[0][0].steps.map((s: { prompt: string }) => s.prompt)).toEqual(['second', 'first']);
  for (let i = 2; i < 8; i++) await press('Add step');
  expect(buttons('Add step')[0].props.disabled).toBeTruthy();
  await act(async () => view.unmount());
});

const sampleBots = [
  { id: 'b1', displayName: 'Scout', routable: true },
  { id: 'b2', displayName: 'Curator', routable: true },
];

test('each step picks its own Bot or the default Bot, and reordering keeps the pick', async () => {
  let view!: ReactTestRenderer;
  const save = jest.fn();
  await act(async () => {
    view = create(
      createElement(WorkflowBuilder, {
        bots: sampleBots,
        front: sampleBots[0],
        workflows: [],
        onSave: save,
        onClose: jest.fn(),
      }),
    );
  });
  const press = (label: string, i = 0) =>
    act(() => {
      view.root
        .findAllByType('Button' as ElementType)
        .filter((b) => b.props.label === label)
        [i].props.onPress();
    });
  const edit = (index: number, text: string) =>
    act(() => {
      view.root.findAllByType('TextField' as ElementType)[index].props.onChangeText(text);
    });
  expect(
    view.root
      .findAllByType('Text' as ElementType)
      .some((t) => String(t.props.children).includes('{{input}}')),
  ).toBe(true);
  expect(
    view.root
      .findAllByType('Text' as ElementType)
      .some((t) => String(t.props.children).includes('Step 1 · Scout')),
  ).toBe(true);
  await edit(0, 'Handoff');
  await edit(1, 'First job');
  act(() => {
    view.root
      .findAllByType('Chip' as ElementType)
      .filter((c) => c.props.label === 'Curator')[0]
      .props.onPress();
  });
  await press('Add step');
  await edit(2, 'Second job');
  await press('Down', 0);
  await press('Save');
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
      createElement(WorkflowBuilder, {
        bots: sampleBots,
        workflows: [initial],
        initial,
        onSave: save,
        onClose: jest.fn(),
      }),
    );
  });
  expect(view.root.findAllByType('TextField' as ElementType)[0].props.value).toBe('Ship');
  act(() => {
    view.root
      .findAllByType('Button' as ElementType)
      .filter((b) => b.props.label === 'Remove step')[1]
      .props.onPress();
  });
  await act(async () => {
    view.root
      .findAllByType('Button' as ElementType)
      .filter((b) => b.props.label === 'Save')[0]
      .props.onPress();
  });
  expect(save.mock.calls[0][0]).toEqual({ id: 'w1', name: 'Ship', steps: [{ id: 's1', prompt: 'One' }] });
  expect(
    view.root
      .findAllByType('Text' as ElementType)
      .some((t) => String(t.props.children) === 'Could not read saved workflows.'),
  ).toBe(true);
  await act(async () => view.unmount());
});
