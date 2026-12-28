// The desk pieces as the screens mount them: the opening's card, the folder
// choice, and what a chat the desk has shows in place of the message box.

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockGate = {
  activeGateway: { id: 'pc' },
  status: 'connected',
  heldSend: null as null | { sessionId: string; state: 'open' | 'maybe' },
  readWork: jest.fn(),
  setFolderChats: jest.fn(async () => undefined),
  selectSession: jest.fn(async () => true),
  requestSurface: jest.fn(),
  selectedBotId: undefined as string | undefined,
  reloadHistory: jest.fn(async () => undefined),
  clearHeldSend: jest.fn(),
  continueAnyway: jest.fn(),
};
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGate }));
jest.mock('@/hooks/use-session-labels', () => ({ useSessionLabels: () => ({ labels: {}, update: jest.fn() }) }));
jest.mock('@/components/work/desk-card', () => ({
  DeskCard: (props: Record<string, unknown>) => {
    const { createElement } = require('react');
    return createElement('DeskCardStub', props);
  },
}));
jest.mock('@/components/work/folder-sheet', () => ({
  FolderSheet: (props: Record<string, unknown>) => {
    const { createElement } = require('react');
    return createElement('FolderSheetStub', props);
  },
}));
jest.mock('@/components/ui/BaseSheet', () => ({ BaseSheet: ({ children }: { children: unknown }) => children }));
jest.mock('@/components/ui', () => ({
  Text: ({ children }: { children: unknown }) => {
    const { createElement } = require('react');
    return createElement('Text', null, children);
  },
}));
jest.mock('@/components/tools/button-sheet', () => ({
  AddFolder: (props: Record<string, unknown>) => {
    const { createElement } = require('react');
    return createElement('AddFolderStub', props);
  },
}));

import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FolderChooser } from '@/components/work/folder-chooser';
import { OpeningDesk } from '@/components/work/opening-desk';
import { useHeldChat, type HeldChat } from '@/hooks/use-held-chat';
import { folderMemory } from '@/lib/work/folder-memory';

const usual = { id: null, name: 'home', path: '/home', there: true, chats: 0 };
const bots = [{ id: 'claude', backendId: 'cl' }];
const row = (id: string, desk?: string) => ({
  id, backendId: 'cl', title: id, last_active: 5, folder: { id: 'f1', name: 'orchard' }, ...(desk ? { desk } : {}),
});
const work = (...chats: ReturnType<typeof row>[]) => ({ chats, folders: [usual], missing: [] });
const flush = async () => { await act(async () => { await jest.advanceTimersByTimeAsync(1); }); };

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockGate.heldSend = null;
});
afterEach(() => jest.useRealTimers());

async function render(node: React.ReactElement) {
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(node); });
  await flush();
  return tree;
}
const stubs = (tree: ReactTestRenderer, type: string) => tree.root.findAll((n) => String(n.type) === type);

test('the opening shows no card with nothing live, and the live chat with its Bot otherwise', async () => {
  mockGate.readWork.mockResolvedValue(work(row('quiet'), row('maybe', 'maybe')));
  const none = await render(<OpeningDesk bots={bots} active onMore={jest.fn()} />);
  expect(stubs(none, 'DeskCardStub')).toHaveLength(0);

  mockGate.readWork.mockResolvedValue(work(row('a', 'working'), row('b', 'open')));
  const two = await render(<OpeningDesk bots={bots} active onMore={jest.fn()} />);
  const [card] = stubs(two, 'DeskCardStub');
  expect(card.props.chat.id).toBe('a');
  expect(card.props.chat.scope).toMatchObject({ backendId: 'cl', botId: 'claude', folderId: 'f1' });
  expect(card.props.more).toBe(1);
  await act(async () => { card.props.onOpen(card.props.chat); });
  expect(mockGate.requestSurface).toHaveBeenCalledWith({ kind: 'bot', botId: 'claude' });
});

test('adding a folder turns its switch on and chooses it', async () => {
  mockGate.readWork.mockResolvedValue(work());
  const onClose = jest.fn();
  const choice = { value: null, label: 'home', folders: [usual] };
  const tree = await render(
    <FolderChooser botName="Claude Code" botKey="bot:claude" choice={choice} onClose={onClose} />,
  );
  await act(async () => { stubs(tree, 'FolderSheetStub')[0].props.onAdd(); });
  await act(async () => {
    stubs(tree, 'AddFolderStub')[0].props.picked({ environmentId: 'folder:f9', label: 'new', root: 0 });
  });
  await flush();
  expect(mockGate.setFolderChats).toHaveBeenCalledWith('f9', true);
  expect(folderMemory.lookup('pc').forNew('claude', 'cl')).toBe('f9');
  expect(mockGate.readWork).toHaveBeenCalledWith('pc');
  expect(onClose).toHaveBeenCalled();
});

test('choosing a folder is remembered for that Bot', async () => {
  const onClose = jest.fn();
  const tree = await render(
    <FolderChooser botName="Codex" botKey="bot:codex" choice={{ value: null, label: 'home', folders: [usual] }} onClose={onClose} />,
  );
  act(() => stubs(tree, 'FolderSheetStub')[0].props.onChoose('f1'));
  expect(folderMemory.lookup('pc').forNew('codex')).toBe('f1');
  expect(onClose).toHaveBeenCalled();
});

let held: HeldChat;
const record = (value: HeldChat) => { held = value; return null; };
function Probe({ sessionId = 'a' }: { sessionId?: string }) {
  return record(useHeldChat({ active: true, sessionId, backendId: 'cl' }));
}

test.each([['open', 'open'], ['working', 'open'], ['maybe', 'maybe']])(
  'a chat the desk has %s is held, and read again every four seconds',
  async (desk, state) => {
    mockGate.readWork.mockResolvedValue(work(row('a', desk)));
    await render(<Probe />);
    expect(held.state).toBe(state);
    expect(held.anyway === undefined).toBe(state === 'open');
    mockGate.reloadHistory.mockClear();
    await act(async () => { await jest.advanceTimersByTimeAsync(8_000); });
    expect(mockGate.reloadHistory).toHaveBeenCalledTimes(2);
  },
);

test('the message box comes back once the desk closes the chat', async () => {
  mockGate.readWork.mockResolvedValue(work(row('a', 'open')));
  await render(<Probe />);
  mockGate.readWork.mockResolvedValue(work(row('a')));
  await act(async () => { await jest.advanceTimersByTimeAsync(4_100); });
  expect(held.state).toBeNull();
});

test('a refused send holds the chat until a read lists it as free', async () => {
  // Each read is its own object, as the parsed answer is.
  mockGate.readWork.mockImplementation(async () => work());
  const tree = await render(<Probe />);
  mockGate.heldSend = { sessionId: 'a', state: 'maybe' };
  await act(async () => { tree.update(<Probe />); });
  expect(held.state).toBe('maybe');
  act(() => held.anyway!());
  expect(mockGate.continueAnyway).toHaveBeenCalledWith('a');
  // A chat the list doesn't hold says nothing about the desk.
  await act(async () => { await jest.advanceTimersByTimeAsync(4_100); });
  expect(mockGate.clearHeldSend).not.toHaveBeenCalled();
  mockGate.readWork.mockImplementation(async () => work(row('a')));
  await act(async () => { await jest.advanceTimersByTimeAsync(4_100); });
  expect(mockGate.clearHeldSend).toHaveBeenCalled();
});
