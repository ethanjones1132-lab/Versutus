import { type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Switch } from 'react-native';
import { ButtonSheet } from '@/components/tools/button-sheet';
import { Deck } from '@/components/tools/deck';
import type { ToolButton } from '@/lib/tools/buttons';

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
jest.mock('@/context/tools-provider', () => ({ useTools: () => mockTools }));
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
jest.mock('@/components/tools/button-key', () => ({ ButtonKey: 'Key', icons: {} }));
jest.mock('@/components/tools/use-front-bot', () => ({
  useFrontBot: () => ({ tone: { from: '#ffffff', to: '#000000' } }),
}));
jest.mock('@/components/ui', () => ({
  BaseSheet: 'Sheet',
  Button: 'Button',
  Icon: 'Icon',
  Text: 'Text',
  TextField: 'Field',
  Chip: 'Chip',
  ConfirmSheet: 'Confirm',
}));
let view: ReactTestRenderer;
const all = (name: string) => view.root.findAllByType(name as ElementType);
const button = (label: string) => all('Button').find((item) => item.props.label === label)!;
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
  expect(button('Save').props.disabled).toBe(true);
  await change(0, 'Push');
  await change(1, 'git push --force');
  expect(all('Key')[0].props.button).toMatchObject({ name: 'Push', askFirst: true });
  await act(async () => view.root.findAllByType(Switch)[0].props.onValueChange(false));
  await change(1, 'node gate/cli.mjs service restart');
  expect(button('Save').props.disabled).toBe(true);
  await change(1, 'git push -f');
  expect(button('Save').props.disabled).toBe(false);
  mockTools.save.mockResolvedValueOnce(false);
  await act(async () => button('Save').props.onPress());
  expect(mockTools.save).toHaveBeenCalledWith(
    expect.objectContaining({ askFirst: false, name: 'Push', command: 'git push -f' }),
  );
  expect(close).not.toHaveBeenCalled();
  expect(all('Field')[1].props.value).toBe('git push -f');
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
  expect(button('Run').props.disabled).toBe(true);
  await change(0, 'brief');
  await act(async () => button('Run').props.onPress());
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
