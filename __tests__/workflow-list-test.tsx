import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';
import { WorkflowList } from '@/components/tools/workflow-list';
import { useTools } from '@/context/tools-provider';
import { useGateway } from '@/context/gateway-provider';
import { useToolBots } from '@/components/tools/use-tool-bots';

// tokens.ts only needs Easing for its motion curves.
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: jest.fn(async () => {}) } }));
jest.mock('@/components/ui', () => ({
  // The frame's own back button and footer, around the content.
  BaseSheet: ({ children, footer, onBack, ...props }: Record<string, unknown>) => {
    const { createElement: make } = jest.requireActual<typeof import('react')>('react');
    return make(
      'BaseSheet',
      props,
      onBack ? make('BackButton', { accessibilityLabel: 'Back', onPress: onBack }) : null,
      children as never,
      footer as never,
    );
  },
  Button: 'Button',
  Card: 'Card',
  Chip: 'Chip',
  ConfirmSheet: 'ConfirmSheet',
  EmptyState: 'EmptyState',
  Skeleton: 'Skeleton',
  Text: 'Text',
  TextField: 'TextField',
  Icon: 'Icon',
}));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/context/tools-provider', () => ({ useTools: jest.fn() }));
jest.mock('@/context/routines-provider', () => ({
  useRoutines: () => ({ movedIds: [] as string[] }),
}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: jest.fn() }));
jest.mock('@/components/tools/use-tool-bots', () => ({ useToolBots: jest.fn() }));
const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: (...args: unknown[]) => mockNavigate(...args) }),
}));

const useToolsMock = useTools as jest.Mock;
const useGatewayMock = useGateway as jest.Mock;
const useToolBotsMock = useToolBots as jest.Mock;

const bots = [
  { id: 'b1', displayName: 'Scout', routable: true, backendId: 'env1' },
  { id: 'b2', displayName: 'Curator', routable: true, backendId: 'env1' },
];
const workflows = [
  {
    id: 'w1',
    name: 'Ship a change',
    steps: [
      { id: 's1', prompt: 'Review {{input}}', botId: 'b1' },
      { id: 's2', prompt: 'Ship it', botId: 'b2' },
    ],
  },
  { id: 'w2', name: 'Weekly review', steps: [{ id: 's3', prompt: 'Summarise the week' }] },
];

function makeOwner(overrides: Record<string, unknown> = {}) {
  return {
    ready: true,
    workflows,
    runs: [],
    error: undefined,
    save: jest.fn(async (_workflow: unknown) => {}),
    remove: jest.fn(async (_id: string) => {}),
    start: jest.fn(async () => 'run-new'),
    resume: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    ...overrides,
  };
}

function setup(owner = makeOwner(), extra: Record<string, unknown> = {}) {
  const selectSession = jest.fn(async () => true);
  const requestSurface = jest.fn();
  useToolsMock.mockReturnValue({
    connected: true,
    offline: 'Can’t reach Ethanspc',
    workflows: owner,
    ...extra,
  });
  useGatewayMock.mockReturnValue({
    activeManifest: { endpoints: { bots: '/v1/bots', sessions: '/v1/sessions', turns: '/v1/turns' } },
    pendingQuestions: [],
    pendingApprovals: [],
    selectedBackendId: 'env1',
    backends: [{ id: 'env1' }],
    selectSession,
    requestSurface,
  });
  useToolBotsMock.mockReturnValue({ bots, front: bots[0], online: true, error: undefined, retry: jest.fn() });
  return { owner, selectSession, requestSurface };
}

function buttons(view: ReactTestRenderer, label: string | RegExp) {
  return view.root.findAll(
    (node) =>
      typeof node.props.onPress === 'function' &&
      typeof node.props.accessibilityLabel === 'string' &&
      (typeof label === 'string'
        ? node.props.accessibilityLabel === label
        : label.test(node.props.accessibilityLabel)),
  );
}
async function press(view: ReactTestRenderer, label: string | RegExp, index = 0) {
  await act(async () => {
    await buttons(view, label)[index].props.onPress();
  });
}
function sheet(view: ReactTestRenderer) {
  return view.root.findAllByType('BaseSheet' as ElementType)[0].props;
}
function lines(view: ReactTestRenderer) {
  return view.root
    .findAll((node) => typeof node.type === 'string' && node.props.testID === 'step-line')
    .map((node) => StyleSheet.flatten(node.props.style).opacity);
}
function words(view: ReactTestRenderer) {
  return view.root
    .findAllByType('Text' as ElementType)
    .map((t) => String(t.props.children))
    .join(' | ');
}
function hosts(view: ReactTestRenderer, type: string) {
  return view.root.findAllByType(type as ElementType);
}
async function render(props: { runId?: string; onClose?: () => void; onMake?: (id: string) => void }) {
  let view!: ReactTestRenderer;
  await act(async () => {
    view = create(
      createElement(WorkflowList, {
        onClose: props.onClose ?? jest.fn(),
        onMake: props.onMake ?? jest.fn(),
        ...(props.runId ? { runId: props.runId } : {}),
      }),
    );
  });
  return view;
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('the sheet lists workflows as one card each, with the handoff rule', async () => {
  const onMake = jest.fn();
  setup();
  const view = await render({ onMake });
  expect(sheet(view).title).toBe('Workflows');
  expect(sheet(view).note).toBe('Each Bot builds on the one before');
  expect(words(view)).not.toContain('Default Bot:');
  expect(buttons(view, 'Ship a change, 2 steps')).toHaveLength(1);
  expect(buttons(view, 'Weekly review, 1 step')).toHaveLength(1);
  await press(view, 'Ship a change, 2 steps');
  expect(sheet(view).title).toBe('Ship a change');
  expect(sheet(view).note).toBe('Each Bot waits for the one before');
  expect(words(view)).toContain('Review {{input}}');
  expect(words(view)).toContain('Curator');
  expect(lines(view)).toEqual([0.45]);
  await press(view, 'Make a button');
  expect(onMake).toHaveBeenCalledWith('w1');
  await press(view, 'Back');
  expect(sheet(view).title).toBe('Workflows');
  await act(async () => view.unmount());
});

test('New workflow opens the builder, saves and returns to the list; editing prefills the steps', async () => {
  const { owner } = setup();
  const view = await render({});
  await press(view, 'New workflow');
  expect(sheet(view).title).toBe('New workflow');
  const fields = hosts(view, 'TextField');
  act(() => fields[0].props.onChangeText('Nightly check'));
  act(() => fields[1].props.onChangeText('Look at the build'));
  await press(view, 'Save');
  expect(owner.save).toHaveBeenCalledTimes(1);
  expect(owner.save.mock.calls[0][0]).toMatchObject({
    name: 'Nightly check',
    steps: [{ prompt: 'Look at the build' }],
  });
  expect(sheet(view).title).toBe('Workflows');
  await press(view, 'Ship a change, 2 steps');
  await press(view, 'Edit');
  expect(hosts(view, 'TextField')[0].props.value).toBe('Ship a change');
  expect(hosts(view, 'TextField')[1].props.value).toBe('Review {{input}}');
  await press(view, 'Back');
  expect(sheet(view).title).toBe('Ship a change');
  await act(async () => view.unmount());
});

test('a workflow with {{input}} asks for input before starting and shows the run', async () => {
  const runs: unknown[] = [];
  const { owner } = setup(makeOwner({ runs }));
  owner.start.mockImplementation(async () => {
    runs.unshift({
      runId: 'run-new',
      workflowId: 'w1',
      name: 'Ship a change',
      steps: workflows[0].steps,
      input: 'PR 42',
      at: 0,
      status: 'running',
      turns: [{ turnId: 't1' }],
    });
    return 'run-new';
  });
  const view = await render({});
  await press(view, 'Ship a change, 2 steps');
  await press(view, 'Run it');
  expect(owner.start).not.toHaveBeenCalled();
  expect(hosts(view, 'TextField').some((f) => f.props.accessibilityLabel === 'Workflow input')).toBe(true);
  act(() => {
    hosts(view, 'TextField')
      .find((f) => f.props.accessibilityLabel === 'Workflow input')!
      .props.onChangeText('PR 42');
  });
  await press(view, 'Run');
  expect(owner.start).toHaveBeenCalledWith('w1', 'PR 42');
  expect(words(view)).toContain('Step 1 of 2');
  expect(words(view)).toContain('Review PR 42');
  expect(words(view)).toContain('Curator');
  await act(async () => view.unmount());
});

test('a supplied runId opens that run at once, with steps, answers and a lit handoff line', async () => {
  const run = {
    runId: 'run-1',
    workflowId: 'w1',
    name: 'Ship a change',
    steps: workflows[0].steps,
    input: 'PR 42',
    at: 1,
    status: 'running',
    turns: [
      { turnId: 't1', sessionId: 'sess-1', text: 'Looks good' },
      { turnId: 't2', sessionId: 'sess-2' },
    ],
  };
  setup(makeOwner({ runs: [run] }));
  const view = await render({ runId: 'run-1' });
  expect(sheet(view).title).toBe('Ship a change');
  // The answered step's light runs on; the run says who is working and can be stopped.
  expect(lines(view)).toEqual([1]);
  expect(buttons(view, 'Curator is working')[0].props.disabled).toBe(true);
  expect(buttons(view, 'Stop')).toHaveLength(1);
  expect(words(view)).toContain('Step 2 of 2');
  expect(words(view)).toContain('Looks good');
  expect(words(view)).toContain('Review PR 42');
  expect(words(view)).toContain('Working…');
  await act(async () => view.unmount());
});

test('a paused run offers Continue and a running run offers Stop', async () => {
  const base = {
    runId: 'run-1',
    workflowId: 'w1',
    name: 'Ship a change',
    steps: workflows[0].steps,
    at: 1,
    status: 'paused',
    turns: [
      { turnId: 't1', text: 'Reviewed' },
      { turnId: 't2', prepared: true },
    ],
  };
  const { owner } = setup(makeOwner({ runs: [base] }));
  const view = await render({ runId: 'run-1' });
  expect(words(view)).toContain('Paused after step 2');
  await press(view, 'Continue');
  expect(owner.resume).toHaveBeenCalledWith('run-1');
  const running = { ...base, status: 'running' };
  const second = setup(makeOwner({ runs: [running] }));
  const other = await render({ runId: 'run-1' });
  await press(other, 'Stop');
  expect(second.owner.stop).toHaveBeenCalledWith('run-1');
  await act(async () => {
    view.unmount();
    other.unmount();
  });
});

test('a pending Bot question shows Waiting on you and opens that chat', async () => {
  const run = {
    runId: 'run-1',
    workflowId: 'w1',
    name: 'Ship a change',
    steps: workflows[0].steps,
    at: 1,
    status: 'running',
    turns: [
      { turnId: 't1', text: 'Reviewed' },
      { turnId: 't2', sessionId: 'sess-2' },
    ],
  };
  setup(makeOwner({ runs: [run] }));
  useGatewayMock.mockReturnValue({
    activeManifest: { endpoints: { bots: '/v1/bots', sessions: '/v1/sessions', turns: '/v1/turns' } },
    pendingQuestions: [{ questionId: 'q1', sessionId: 'sess-2', prompts: [] }],
    pendingApprovals: [],
    selectedBackendId: 'env1',
    backends: [{ id: 'env1' }],
    selectSession: jest.fn(async () => true),
    requestSurface: jest.fn(),
  });
  const onClose = jest.fn();
  const view = await render({ runId: 'run-1', onClose });
  expect(words(view)).toContain('Waiting on you');
  await press(view, 'Answer in chat');
  expect(useGatewayMock().selectSession).toHaveBeenCalledWith('sess-2', { backendId: 'env1', botId: 'b2' });
  expect(useGatewayMock().requestSurface).toHaveBeenCalledWith({ kind: 'bot', botId: 'b2' });
  expect(mockNavigate).toHaveBeenCalledWith('/chat');
  expect(onClose).toHaveBeenCalled();
  await act(async () => view.unmount());
});

test('a failed run says its error once, under the step it belongs to', async () => {
  const run = {
    runId: 'run-1',
    workflowId: 'w1',
    name: 'Ship a change',
    steps: workflows[0].steps,
    at: 1,
    status: 'failed',
    error: 'Curator is not answering',
    turns: [{ turnId: 't1', text: 'Reviewed' }, { turnId: 't2' }],
  };
  setup(makeOwner({ runs: [run] }));
  const view = await render({ runId: 'run-1' });
  expect(words(view).split('Curator is not answering')).toHaveLength(2);
  expect(words(view)).toContain('Failed');
  await press(view, 'Back');
  expect(buttons(view, 'Ship a change, Curator is not answering')).toHaveLength(1);
  await act(async () => view.unmount());
});

test('deleting is in the editor, asks first and removes the workflow', async () => {
  const { owner } = setup();
  const view = await render({});
  expect(buttons(view, 'Delete workflow')).toHaveLength(0);
  await press(view, 'Ship a change, 2 steps');
  await press(view, 'Edit');
  await press(view, 'Delete workflow');
  const confirm = hosts(view, 'ConfirmSheet')[0];
  expect(confirm.props.visible).toBe(true);
  act(() => {
    confirm.props.onConfirm();
  });
  await act(async () => {});
  expect(owner.remove).toHaveBeenCalledWith('w1');
  await act(async () => view.unmount());
});

test('offline and older Gate states say why and refuse a start', async () => {
  const { owner } = setup(makeOwner(), { connected: false });
  const offline = await render({});
  expect(words(offline)).toContain('Can’t reach Ethanspc');
  await press(offline, 'Ship a change, 2 steps');
  expect(words(offline)).toContain('Can’t reach Ethanspc');
  await press(offline, 'Run it');
  expect(owner.start).not.toHaveBeenCalled();
  await act(async () => offline.unmount());
  setup();
  useGatewayMock.mockReturnValue({ activeManifest: {}, pendingQuestions: [], pendingApprovals: [] });
  const older = await render({});
  expect(words(older)).toContain('Update the Gate to ask Bots independently.');
  await act(async () => older.unmount());
});

test('Run it is busy from the tap until the run opens, so it cannot start twice', async () => {
  let finish!: (id: string) => void;
  const { owner } = setup(
    makeOwner({ start: jest.fn(() => new Promise<string>((resolve) => (finish = resolve))) }),
  );
  const view = await render({});
  await press(view, 'Weekly review, 1 step');
  await press(view, 'Run it');
  expect(buttons(view, 'Run it')[0].props.disabled).toBe(true);
  await press(view, 'Run it');
  expect(owner.start).toHaveBeenCalledTimes(1);
  await act(async () => finish('run-new'));
  await act(async () => view.unmount());
});

test('a turn with no conversation says so while connected, and the list names no default Bot', async () => {
  const run = {
    runId: 'run-1',
    workflowId: 'w1',
    name: 'Ship a change',
    steps: workflows[0].steps,
    at: 0,
    status: 'running',
    turns: [{ turnId: 't1' }],
  };
  setup(makeOwner({ runs: [run] }));
  useGatewayMock.mockReturnValue({
    activeManifest: { endpoints: { bots: '/v1/bots', sessions: '/v1/sessions', turns: '/v1/turns' } },
    pendingQuestions: [{ sessionId: undefined }],
    pendingApprovals: [{ runId: 'run-1' }],
  });
  const view = await render({ runId: 'run-1' });
  await press(view, 'Answer in chat');
  expect(words(view)).toContain('No conversation to open.');
  await press(view, 'Back');
  expect(words(view)).not.toContain('Default Bot:');
  await act(async () => view.unmount());
});

test('a run being stopped says so and keeps Stop', async () => {
  const run = {
    runId: 'r1', workflowId: 'w1', name: 'Ship a change', steps: workflows[0].steps, at: 0, at_: 0,
    status: 'stopping', turns: [{ turnId: 't', createdAt: 1 }],
  };
  const { owner } = setup(makeOwner({ runs: [run] }));
  let view = await render({ runId: 'r1' });
  expect(words(view)).toContain('Stopping…');
  expect(words(view)).not.toContain('Stopped');
  const stop = () => view.root.findAll((node) => node.props.label === 'Stop')[0];
  expect(stop().props.disabled).toBeFalsy();
  await act(async () => { stop().props.onPress(); });
  expect(owner.stop).toHaveBeenCalledWith('r1');
  act(() => view.unmount());

  setup(makeOwner({ runs: [{ ...run, error: 'Couldn’t stop it. Try again.' }] }));
  view = await render({ runId: 'r1' });
  expect(words(view)).toContain('Couldn’t stop it. Try again.');
  expect(view.root.findAll((node) => node.props.label === 'Stop').length).toBeGreaterThan(0);
  act(() => view.unmount());
});

test('leaving a changed workflow asks before Back or close', async () => {
  setup();
  const onClose = jest.fn();
  const view = await render({ onClose });
  const ask = () => view.root.findAll((n) => String(n.type) === 'ConfirmSheet' && n.props.title === 'Discard changes?' && n.props.visible);
  const newWorkflow = () => view.root.findAll((n) => n.props.label === 'New workflow' && n.props.onPress)[0];
  await act(async () => { newWorkflow().props.onPress(); });
  await press(view, 'Back');
  expect(ask()).toHaveLength(0);
  await act(async () => { newWorkflow().props.onPress(); });
  await act(async () => { view.root.findAll((n) => String(n.type) === 'TextField')[0].props.onChangeText('Draft'); });
  await press(view, 'Back');
  expect(ask()).toHaveLength(1);
  await act(async () => { ask()[0].props.onCancel(); });
  await act(async () => { sheet(view).onClose(); });
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { ask()[0].props.onConfirm(); });
  expect(onClose).toHaveBeenCalled();
  act(() => view.unmount());
});

test('a finished run can be run again from where its answers are', async () => {
  const run = {
    runId: 'run-1', workflowId: 'w1', name: 'Ship a change', steps: workflows[0].steps, input: 'PR 42', at: 2,
    status: 'done', turns: [{ turnId: 't1', text: 'Looks good' }, { turnId: 't2', text: 'Shipped' }],
  };
  setup(makeOwner({ runs: [run] }));
  const view = await render({ runId: 'run-1' });
  expect(buttons(view, 'Stop')).toHaveLength(0);
  await press(view, 'Run it again');
  // This one asks for its text first, as any start does.
  expect(hosts(view, 'TextField').some((f) => f.props.accessibilityLabel === 'Workflow input')).toBe(true);
  await act(async () => view.unmount());
});
