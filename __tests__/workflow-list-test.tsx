import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { WorkflowList } from '@/components/tools/workflow-list';
import { useTools } from '@/context/tools-provider';
import { useGateway } from '@/context/gateway-provider';
import { useToolBots } from '@/components/tools/use-tool-bots';

jest.mock('@/components/ui', () => ({
  BaseSheet: 'BaseSheet',
  Button: 'Button',
  Card: 'Card',
  Chip: 'Chip',
  ConfirmSheet: 'ConfirmSheet',
  EmptyState: 'EmptyState',
  Skeleton: 'Skeleton',
  Text: 'Text',
  TextField: 'TextField',
}));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/context/tools-provider', () => ({ useTools: jest.fn() }));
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

function buttons(view: ReactTestRenderer, label: string) {
  return view.root.findAllByType('Button' as ElementType).filter((b) => b.props.label === label);
}
function press(view: ReactTestRenderer, label: string, index = 0) {
  act(() => {
    buttons(view, label)[index].props.onPress();
  });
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

test('the sheet lists workflows, the default Bot and the handoff rule, and Make a button passes the workflow id', async () => {
  const onMake = jest.fn();
  setup();
  const view = await render({ onMake });
  expect(hosts(view, 'BaseSheet')[0].props.title).toBe('Workflows');
  expect(words(view)).toContain('Ship a change');
  expect(words(view)).toContain('Default Bot: Scout');
  expect(words(view)).toContain('Each Bot gets the answer from the step before it.');
  expect(press(view, 'Make a button', 0)).toBeUndefined();
  expect(onMake).toHaveBeenCalledWith('w1');
  await act(async () => view.unmount());
});

test('New workflow opens the builder, saves and returns to the list; editing prefills the steps', async () => {
  const { owner } = setup();
  const view = await render({});
  press(view, 'New workflow');
  expect(hosts(view, 'BaseSheet')[0].props.title).toBe('New workflow');
  const fields = hosts(view, 'TextField');
  act(() => fields[0].props.onChangeText('Nightly check'));
  act(() => fields[1].props.onChangeText('Look at the build'));
  press(view, 'Save');
  await act(async () => {});
  expect(owner.save).toHaveBeenCalledTimes(1);
  expect(owner.save.mock.calls[0][0]).toMatchObject({
    name: 'Nightly check',
    steps: [{ prompt: 'Look at the build' }],
  });
  expect(hosts(view, 'BaseSheet')[0].props.title).toBe('Workflows');
  press(view, 'Edit', 0);
  expect(hosts(view, 'TextField')[0].props.value).toBe('Ship a change');
  expect(hosts(view, 'TextField')[1].props.value).toBe('Review {{input}}');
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
  press(view, 'Run it', 0);
  expect(owner.start).not.toHaveBeenCalled();
  expect(hosts(view, 'TextField').some((f) => f.props.accessibilityLabel === 'Workflow input')).toBe(true);
  act(() => {
    hosts(view, 'TextField')
      .find((f) => f.props.accessibilityLabel === 'Workflow input')!
      .props.onChangeText('PR 42');
  });
  press(view, 'Run');
  await act(async () => {});
  expect(owner.start).toHaveBeenCalledWith('w1', 'PR 42');
  expect(words(view)).toContain('Step 1 of 2');
  expect(words(view)).toContain('Review PR 42');
  expect(words(view)).toContain('Step 2 · Curator');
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
  expect(hosts(view, 'BaseSheet')[0].props.title).toBe('Workflow run');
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
  press(view, 'Continue');
  await act(async () => {});
  expect(owner.resume).toHaveBeenCalledWith('run-1');
  const running = { ...base, status: 'running' };
  const second = setup(makeOwner({ runs: [running] }));
  const other = await render({ runId: 'run-1' });
  press(other, 'Stop');
  await act(async () => {});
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
  press(view, 'Answer in chat');
  await act(async () => {});
  expect(useGatewayMock().selectSession).toHaveBeenCalledWith('sess-2', { backendId: 'env1', botId: 'b2' });
  expect(useGatewayMock().requestSurface).toHaveBeenCalledWith({ kind: 'bot', botId: 'b2' });
  expect(mockNavigate).toHaveBeenCalledWith('/chat');
  expect(onClose).toHaveBeenCalled();
  await act(async () => view.unmount());
});

test('deleting asks first and removes the workflow', async () => {
  const { owner } = setup();
  const view = await render({});
  press(view, 'Delete', 0);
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
  press(offline, 'Run it', 0);
  await act(async () => {});
  expect(owner.start).not.toHaveBeenCalled();
  await act(async () => offline.unmount());
  setup();
  useGatewayMock.mockReturnValue({ activeManifest: {}, pendingQuestions: [], pendingApprovals: [] });
  const older = await render({});
  expect(words(older)).toContain('Update the Gate to ask Bots independently.');
  await act(async () => older.unmount());
});
