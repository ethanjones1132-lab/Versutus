import { type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Switch } from 'react-native';
import { BigButton, ChoiceChip, Segments } from '@/components/tools/tool-controls';
import { ButtonSheet } from '@/components/tools/button-sheet';
import { Deck } from '@/components/tools/deck';
import { symbols, type ToolButton } from '@/lib/tools/buttons';

const folder = { environmentId: 'project', root: 0, label: 'Project', path: 'C:/Project' };
const mockTools = {
  connected: true,
  canRunCommands: true,
  canAsk: true,
  ready: true,
  buttons: [] as ToolButton[],
  folders: [folder],
  workflows: { ready: true, workflows: [{ id: 'w', name: 'Write', steps: [{ prompt: '{{input}}' }] }] },
  save: jest.fn(),
  press: jest.fn(),
  disarm: jest.fn(),
  markSeen: jest.fn(),
  error: jest.fn(),
};
// tokens.ts only needs Easing for its motion curves.
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/context/tools-provider', () => ({ useTools: () => mockTools }));
jest.mock('@/context/routines-provider', () => ({
  useRoutines: () => ({ movedIds: [] as string[] }),
}));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => ({ activeGateway: { id: 'g' } }) }));
jest.mock('@/context/bot-roster-provider', () => ({
  useBotRoster: () => ({
    gatewayId: 'g',
    bots: [{ id: 'b', displayName: 'Bee', routable: true }],
    fullRead: true,
  }),
}));
jest.mock('@/lib/gateway/bot-home-store', () => ({ useBotHome: () => ({ defaultId: 'b' }) }));
jest.mock('@/lib/gateway/client', () => ({ createTurnId: () => 'new' }));
jest.mock('expo-router', () => ({ useRouter: () => ({}) }));
jest.mock('@/components/tools/button-key', () => ({ ButtonKey: 'Key', NewKey: 'NewKey', icons: {} }));
jest.mock('@/components/tools/bot-pick', () => ({ BotPick: 'BotPick' }));
jest.mock('@/components/tools/use-front-bot', () => ({
  useFrontBot: () => ({ tone: { from: '#ffffff', to: '#000000' } }),
}));
jest.mock('@/components/ui', () => ({
  // The footer is the sheet's to place; here it follows the content.
  BaseSheet: ({ children, footer, ...props }: { children: unknown; footer?: unknown }) => {
    mockSheet = props as typeof mockSheet;
    return [children, footer];
  },
  Button: 'Button',
  Icon: 'Icon',
  Text: 'Text',
  TextField: 'Field',
  Chip: 'Chip',
  ConfirmSheet: 'Confirm',
}));
let view: ReactTestRenderer;
let mockSheet: { onClose: () => void; holdsDraft?: boolean };
const all = (name: string) => view.root.findAllByType(name as ElementType);
const big = (label: string) => view.root.findAllByType(BigButton).find((item) => item.props.label === label)!;
const change = (index: number, text: string) =>
  act(() => {
    all('Field')[index].props.onChangeText(text);
  });
afterEach(async () => {
  await act(async () => view.unmount());
  mockTools.buttons = [];
  jest.clearAllMocks();
});

test('preview, explicit confirmation choice, blocked commands and a refused write keep the draft intact', async () => {
  const close = jest.fn();
  await act(async () => {
    view = create(
      <ButtonSheet initial={{ kind: 'command', command: '', location: folder }} onClose={close} />,
    );
  });
  expect(big('Add to your buttons').props.disabled).toBe(true);
  await change(0, 'Push');
  await change(1, 'git push --force');
  expect(all('Key')[0].props.button).toMatchObject({ name: 'Push', askFirst: true });
  await act(async () => view.root.findAllByType(Switch)[0].props.onValueChange(false));
  await change(1, 'node gate/cli.mjs service restart');
  expect(big('Add to your buttons').props.disabled).toBe(true);
  await change(1, 'git push -f');
  expect(big('Add to your buttons').props.disabled).toBe(false);
  mockTools.save.mockResolvedValueOnce(false);
  await act(async () => big('Add to your buttons').props.onPress());
  expect(mockTools.save).toHaveBeenCalledWith(
    expect.objectContaining({ askFirst: false, name: 'Push', command: 'git push -f' }),
  );
  expect(close).not.toHaveBeenCalled();
  expect(all('Field')[1].props.value).toBe('git push -f');
});

test('the sheet shows the kinds this Gate can do, the folder chosen, and a symbol for every kind', async () => {
  mockTools.canRunCommands = false;
  await act(async () => {
    view = create(<ButtonSheet onClose={jest.fn()} />);
  });
  const segments = () => view.root.findByType(Segments).props.options.map((o: { label: string }) => o.label);
  expect(segments()).toEqual(['Bot job', 'Workflow']);
  expect(view.root.findAllByType(ChoiceChip).some((c) => c.props.label === 'spark')).toBe(true);
  expect(big('Add to your buttons')).toBeDefined();
  expect(big('Remove button')).toBeUndefined();
  mockTools.canRunCommands = true;
  await act(async () => view.unmount());
  await act(async () => {
    view = create(
      <ButtonSheet initial={{ kind: 'command', command: 'ls', location: folder }} onClose={jest.fn()} />,
    );
  });
  expect(segments()).toEqual(['Command', 'Bot job', 'Workflow']);
  const chosen = view.root.findAllByType(ChoiceChip).find((c) => c.props.label === 'Project')!;
  expect(chosen.props).toMatchObject({ selected: true, role: 'radio' });
  expect(all('Text').map((t) => t.props.children)).toContain('C:/Project');
});

test('editing offers Save, both moves and a named Remove', async () => {
  const saved: ToolButton = {
    id: '1',
    name: 'Job',
    symbol: 'spark',
    showLastLine: false,
    askFirst: false,
    kind: 'bot',
    botId: 'b',
    prompt: 'check',
  };
  mockTools.buttons = [saved];
  await act(async () => {
    view = create(<ButtonSheet initial={saved} onClose={jest.fn()} />);
  });
  for (const label of ['Save', 'Move earlier', 'Move later', 'Remove button']) expect(big(label)).toBeDefined();
  expect(all('BotPick')[0].props.selected).toEqual(['b']);
});

test('an active Bot key offers Stop, and a workflow asks for input before launching', async () => {
  const output = jest.fn();
  const base = { name: 'Job', symbol: 'spark' as const, showLastLine: false, askFirst: false };
  mockTools.buttons = [
    {
      ...base,
      kind: 'bot',
      botId: 'b',
      id: '1',
      prompt: 'check',
      last: { runId: 'r', startedAt: 1, state: 'running', sessionId: 's' },
    },
    { ...base, kind: 'workflow', workflowId: 'w', id: '2' },
  ];
  await act(async () => {
    view = create(<Deck edit={jest.fn()} output={output} workflow={jest.fn()} />);
  });
  await act(async () => all('Key')[0].props.onPress());
  expect(output).toHaveBeenCalledWith('r');
  await act(async () => all('Key')[1].props.onPress());
  expect(mockTools.press).not.toHaveBeenCalled();
  expect(big('Run').props.disabled).toBe(true);
  await change(0, 'brief');
  await act(async () => big('Run').props.onPress());
  expect(mockTools.press).toHaveBeenCalledWith(mockTools.buttons[1], 'brief');
});

test('a Bot key and a workflow key carry the stone of the Bot that does the job', async () => {
  const base = { name: 'Job', symbol: 'spark' as const, showLastLine: false, askFirst: false };
  mockTools.buttons = [
    { ...base, kind: 'workflow', workflowId: 'w', id: '1' },
    { ...base, kind: 'command', command: 'ls', location: folder, id: '2' },
  ];
  await act(async () => {
    view = create(<Deck edit={jest.fn()} output={jest.fn()} workflow={jest.fn()} />);
  });
  expect(all('Key').map((key) => key.props.stone)).toEqual([{ id: 'b', name: 'Bee' }, undefined]);
});

test('the symbol follows the kind until one is picked, and a saved button keeps its own', async () => {
  await act(async () => {
    view = create(<ButtonSheet onClose={jest.fn()} />);
  });
  const selected = () => view.root.findAllByType(ChoiceChip).find((c) => symbols.includes(c.props.label as (typeof symbols)[number]) && c.props.selected)!.props.label;
  const turn = (kind: string) => act(async () => view.root.findByType(Segments).props.onSelect(kind));
  expect(selected()).toBe('terminal');
  await turn('bot');
  expect(selected()).toBe('spark');
  await turn('workflow');
  expect(selected()).toBe('branch');
  await act(async () => view.root.findAllByType(ChoiceChip).find((c) => c.props.label === 'bolt')!.props.onPress());
  await turn('command');
  expect(selected()).toBe('bolt');
});

test('leaving a changed button asks first; an unchanged one just closes', async () => {
  const close = jest.fn();
  await act(async () => {
    view = create(<ButtonSheet initial={{ kind: 'command', command: 'ls', location: folder }} onClose={close} />);
  });
  act(() => mockSheet.onClose());
  expect(close).toHaveBeenCalledTimes(1);
  await change(0, 'List');
  expect(mockSheet.holdsDraft).toBe(true);
  act(() => mockSheet.onClose());
  expect(close).toHaveBeenCalledTimes(1);
  const ask = () => all('Confirm').find((c) => c.props.title === 'Discard changes?')!;
  expect(ask().props).toMatchObject({ visible: true, confirmLabel: 'Discard', cancelLabel: 'Keep editing' });
  act(() => ask().props.onCancel());
  expect(all('Field')[0].props.value).toBe('List');
  act(() => mockSheet.onClose());
  act(() => ask().props.onConfirm());
  expect(close).toHaveBeenCalledTimes(2);
});

test('the name placeholder follows the kind', async () => {
  await act(async () => {
    view = create(<ButtonSheet onClose={jest.fn()} />);
  });
  const placeholders = ['command', 'bot', 'workflow'].map((kind) => {
    act(() => view.root.findByType(Segments).props.onSelect(kind));
    return all('Field')[0].props.placeholder;
  });
  expect(placeholders).toEqual(['Run tests', 'Morning catch-up', 'Ship a change']);
});

test('a button left as it opened asks nothing, however it was touched', async () => {
  const close = jest.fn();
  mockTools.buttons = [
    { id: 'x', kind: 'command', name: 'Test', command: 'npm test', location: folder, symbol: 'terminal', askFirst: false, showLastLine: false },
  ] as ToolButton[];
  await act(async () => {
    view = create(<ButtonSheet initial={mockTools.buttons[0]} onClose={close} />);
  });
  const chip = (label: string) => view.root.findAllByType(ChoiceChip).find((c) => c.props.label === label)!;
  const ask = () => view.root.findAllByType(Switch)[0];
  await act(async () => chip('terminal').props.onPress());
  await act(async () => ask().props.onValueChange(true));
  await act(async () => ask().props.onValueChange(false));
  await act(async () => chip('Project').props.onPress());
  await change(0, 'Tests');
  await change(0, 'Test');
  expect(mockSheet.holdsDraft).toBe(false);
  await act(async () => mockSheet.onClose());
  expect(close).toHaveBeenCalledTimes(1);
});

test('text typed for another kind still counts as a change', async () => {
  await act(async () => {
    view = create(<ButtonSheet initial={{ kind: 'command', command: 'npm test', location: folder }} onClose={jest.fn()} />);
  });
  const kind = (key: string) => act(async () => view.root.findByType(Segments).props.onSelect(key));
  await kind('bot');
  await change(1, 'Sort my inbox');
  await kind('command');
  expect(mockSheet.holdsDraft).toBe(true);
});

test('a folder several agents share is offered once, and the only place is already picked', async () => {
  const before = mockTools.folders;
  mockTools.folders = [
    { environmentId: 'claude', root: 0, label: 'Versutus', path: 'C:\\Projects\\Versutus' },
    { environmentId: 'codex', root: 0, label: 'Versutus', path: 'c:/projects/versutus/' },
  ];
  await act(async () => {
    view = create(<ButtonSheet initial={{ kind: 'command', command: 'git status' }} onClose={jest.fn()} />);
  });
  const places = () => view.root.findAllByType(ChoiceChip).filter((c) => c.props.label === 'Versutus');
  expect(places()).toHaveLength(1);
  expect(places()[0].props.selected).toBe(true);
  // Picking it for the person is not a change they made.
  expect(mockSheet.holdsDraft).toBe(false);
  await act(async () => view.unmount());

  // A saved button keeps the place it was made with, even when a twin comes first.
  await act(async () => {
    view = create(
      <ButtonSheet
        initial={{ kind: 'command', command: 'git status', location: { environmentId: 'codex', root: 0, label: 'Versutus' } }}
        onClose={jest.fn()}
      />,
    );
  });
  expect(places()).toHaveLength(1);
  expect(places()[0].props.selected).toBe(true);
  await act(async () => view.unmount());

  mockTools.folders = [...mockTools.folders, { environmentId: 'x', root: 0, label: 'Reckon', path: 'C:/Projects/Reckon' }];
  await act(async () => {
    view = create(<ButtonSheet initial={{ kind: 'command', command: 'git status' }} onClose={jest.fn()} />);
  });
  expect(view.root.findAllByType(ChoiceChip).filter((c) => ['Versutus', 'Reckon'].includes(c.props.label) && c.props.selected)).toHaveLength(0);
  expect(all('Text').some((t) => t.props.children === 'Pick where it runs.')).toBe(true);
  mockTools.folders = before;
});
