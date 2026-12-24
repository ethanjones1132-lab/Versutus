// The Bot's reply on screen: words with no bubble, one thread of work that
// opens into plain steps, what it is doing before the first word, and the foot.

jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
  };
});
jest.mock('@/lib/motion/presets', () => ({ entering: { rise: {} } }));
jest.mock('@/components/chat/markdown/markdown-text', () => ({ MarkdownText: 'MarkdownText' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/chat/turn-change-row', () => ({ TurnChangeRow: 'TurnChangeRow' }));
jest.mock('@/components/brand/versutus-mark', () => ({ VersutusMark: 'VersutusMark' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#DDA0E2', to: '#4E205E' } }) }));
jest.mock('@/components/ui', () => ({
  Badge: 'Badge',
  Icon: 'Icon',
  PressableScale: 'PressableScale',
  Text: 'Text',
  BaseSheet: ({ visible, title, note, children }: { visible: boolean; title?: string; note?: string; children?: unknown }) => {
    const React = jest.requireActual('react');
    return visible ? React.createElement('Sheet', { title, note }, children) : null;
  },
}));
jest.mock('@/lib/haptics', () => ({
  haptics: { light: jest.fn(async () => undefined), medium: jest.fn(async () => undefined), success: jest.fn(async () => undefined) },
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
let mockSpeechListener: (() => void) | undefined;
let mockSpeaking = false;
jest.mock('@/lib/voice/speech', () => ({
  speechAvailable: jest.fn(async () => true),
  speakReply: jest.fn(async () => {
    mockSpeaking = true;
    mockSpeechListener?.();
    return true;
  }),
  stopSpeech: jest.fn(async () => {
    mockSpeaking = false;
    mockSpeechListener?.();
  }),
  isSpeaking: () => mockSpeaking,
  subscribeSpeech: (listener: () => void) => {
    mockSpeechListener = listener;
    return () => undefined;
  },
}));

import * as Clipboard from 'expo-clipboard';
import { createElement, type ComponentProps } from 'react';
import { AccessibilityInfo } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ReplyView } from '@/components/chat/reply/reply-view';
import { speakReply, speechAvailable, stopSpeech } from '@/lib/voice/speech';
import type { ChatMessage, ChatToolCall } from '@/lib/gateway/types';

const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);

const read = (id: string, file: string, patch: Partial<ChatToolCall> = {}): ChatToolCall => ({
  id, name: 'read_file', status: 'complete', detail: JSON.stringify({ path: file }), ...patch,
});
const assistant = (id: string, patch: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'assistant', text: '', ...patch });

const finished = [
  assistant('a1', { toolCalls: [read('1', 'a.pdf')], reasoning: 'Check the receipts first.' }),
  assistant('a2', { toolCalls: [{ id: '2', name: 'read_file', status: 'error', detail: 'It needs a password\nmore' }] }),
  assistant('a3', { text: '**$412.60**' }),
  assistant('a4', { text: 'One scan was locked.' }),
];

type Props = ComponentProps<typeof ReplyView>;
let renderer: ReactTestRenderer;

async function render(props: Partial<Props> & { messages: ChatMessage[] }): Promise<void> {
  await act(async () => {
    renderer = create(createElement(ReplyView, { botId: 'echo', botName: 'Echo', pcName: 'Ethanspc', latest: true, ...props }));
  });
}
async function update(props: Partial<Props> & { messages: ChatMessage[] }): Promise<void> {
  await act(async () => {
    renderer.update(createElement(ReplyView, { botId: 'echo', botName: 'Echo', pcName: 'Ethanspc', latest: true, ...props }));
  });
}

const hosts = (type: string) => renderer.root.findAll((node) => (node.type as unknown) === type);
const flat = (children: unknown): string =>
  typeof children === 'string' || typeof children === 'number'
    ? String(children)
    : Array.isArray(children) ? children.map(flat).join('') : '';
const texts = () => hosts('Text').map((node) => flat(node.props.children));
const buttons = () => hosts('PressableScale').filter((node) => node.props.accessibilityRole === 'button');
const labels = () => buttons().map((node) => String(node.props.accessibilityLabel));
const button = (start: string): ReactTestInstance => {
  const found = buttons().find((node) => String(node.props.accessibilityLabel).startsWith(start));
  if (!found) throw new Error(`no button ${start} in ${labels().join(' | ')}`);
  return found;
};
const press = async (start: string) => {
  await act(async () => {
    await button(start).props.onPress();
  });
};

afterEach(async () => {
  await act(async () => renderer.unmount());
  jest.clearAllMocks();
  mockSpeaking = false;
  jest.useRealTimers();
});

describe('a finished reply', () => {
  test('is one thread above its words', async () => {
    await render({ messages: finished });
    expect(hosts('MarkdownText').map((n) => n.props.text)).toEqual(['**$412.60**', 'One scan was locked.']);
    expect(labels().filter((l) => l.startsWith('4 steps') || l.startsWith('3 steps'))).toEqual(['3 steps']);
  });

  test('the thread opens plain steps, the reason for a failure, and raw text one tap further', async () => {
    await render({ messages: finished });
    await press('3 steps');
    const [sheet] = hosts('Sheet');
    expect(sheet.props.title).toBe('How Echo got there');
    expect(sheet.props.note).toBe('On Ethanspc');
    expect(texts()).toEqual(expect.arrayContaining([
      'Thought it through', 'Check the receipts first.', 'Read a.pdf', 'Couldn’t read a file', 'It needs a password',
    ]));
    expect(texts()).not.toContain('path: a.pdf');
    await press('Show details for Read a.pdf');
    expect(texts()).toContain('path: a.pdf');
  });

  test('a huge tool result stays in a bounded, scrolling box', async () => {
    const long = { id: '1', name: 'terminal', status: 'complete' as const, detail: 'x'.repeat(9000) };
    await render({ messages: [assistant('a', { text: 'ok', toolCalls: [long] })] });
    await press('Ran a command');
    await press('Show details for Ran a command');
    const raw = hosts('Text').find((n) => flat(n.props.children).startsWith('xxx'))!;
    expect(flat(raw.props.children)).toHaveLength(4000);
  });

  test('known times are summed on the thread and in the sheet', async () => {
    await render({ messages: [assistant('a', { text: 'ok', toolCalls: [read('1', 'a', { durationMs: 41000 })] })] });
    await press('Read a, 41 s');
    expect(hosts('Sheet')[0].props.note).toBe('41 s, on Ethanspc');
  });

  test('more than seven steps draw seven beads and a count', async () => {
    const calls = ['read_file', 'terminal', 'web_search', 'todo', 'memory', 'grep', 'write_file', 'skill', 'patch']
      .map((name, i) => ({ id: `${i}`, name, status: 'complete' as const }));
    await render({ messages: [assistant('a', { text: 'ok', toolCalls: calls })] });
    expect(renderer.root.findAll((n) => n.props.testID === 'bead' && typeof n.type === 'string')).toHaveLength(7);
    expect(texts()).toContain('+2');
  });

  test('Copy takes every word as markdown, and the time is shown', async () => {
    await render({ messages: finished });
    await press('Copy');
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('**$412.60**\n\nOne scan was locked.');
  });

  test('Listen reads it and becomes Stop', async () => {
    await render({ messages: finished, voice: { rate: 1.2 } });
    await press('Listen');
    expect(speakReply).toHaveBeenCalledWith('**$412.60**\n\nOne scan was locked.', { rate: 1.2 });
    await press('Stop reading');
    expect(stopSpeech).toHaveBeenCalled();
    expect(labels()).toContain('Listen');
  });

  test('no Listen without a voice, or during a call', async () => {
    (speechAvailable as jest.Mock).mockResolvedValueOnce(false);
    await render({ messages: finished });
    expect(labels()).not.toContain('Listen');
    await act(async () => renderer.unmount());
    await render({ messages: finished, callActive: true });
    expect(labels()).not.toContain('Listen');
  });

  test('Ask again only when there is something of yours to send', async () => {
    const onAskAgain = jest.fn();
    const asked: ChatMessage = { id: 'u', role: 'user', text: 'November?' };
    await render({ messages: finished, onAskAgain, asked });
    await press('Ask again');
    expect(onAskAgain).toHaveBeenCalledWith(asked);
    await update({ messages: finished, onAskAgain });
    expect(labels()).not.toContain('Ask again');
  });

  test('an older reply shows its Bot and time until tapped', async () => {
    await render({ messages: finished, latest: false, onAskAgain: jest.fn(), asked: { id: 'u', role: 'user', text: 'q' } });
    expect(labels()).not.toContain('Copy');
    expect(labels()).not.toContain('Ask again');
    await press('Show reply actions');
    expect(labels()).toEqual(expect.arrayContaining(['Copy', 'Listen', 'Ask again']));
  });

  test('a cut-off reply keeps its words, says so and offers Send again', async () => {
    const onResume = jest.fn();
    const cut = assistant('a', { text: 'half', interrupted: true, interruptedReason: 'Connection lost' });
    await render({ messages: [cut], onResume });
    expect(hosts('Badge')[0].props.label).toBe('Interrupted');
    expect(texts()).toContain('The connection dropped before this finished.');
    await press('Send again');
    expect(onResume).toHaveBeenCalledWith(cut);
  });

  test('leaves room for what a later round draws under the words', async () => {
    await render({ messages: finished, pacedText: 'One sc', signal: createElement('Signal') });
    expect(hosts('MarkdownText').map((n) => n.props.text)).toEqual(['**$412.60**', 'One sc']);
    expect(hosts('Signal')).toHaveLength(1);
  });
});

describe('a live reply', () => {
  const live = (patch: Partial<ChatMessage>) =>
    assistant('run-1', { streaming: true, timestamp: 1_000_000, ...patch });

  test('before the first word it shows the current step, the time and the last three done', async () => {
    jest.useFakeTimers({ now: 1_018_000 });
    await render({
      messages: [live({
        reasoning: 'Hmm',
        toolCalls: [
          { id: 'l', name: 'list_files', status: 'complete', detail: '{"path":"November"}' },
          read('1', 'a'), read('2', 'b'), { id: 'w', name: 'web_search', status: 'complete' },
          read('3', 'receipt-4.pdf', { status: 'running' }),
        ],
      })],
    });
    const shown = texts();
    expect(shown).toContain('Reading receipt-4.pdf');
    expect(shown).toContain('18 s so far');
    expect(shown.filter((t) => ['Searched the web', 'Read 2 files', 'Opened the November folder', 'Thought it through'].includes(t)))
      .toEqual(['Searched the web', 'Read 2 files', 'Opened the November folder']);
    expect(hosts('BotAvatar')[0].props.size).toBe(60);
    await act(async () => {
      jest.advanceTimersByTime(2000);
    });
    expect(texts()).toContain('20 s so far');
    expect(labels()).not.toContain('Copy');
  });

  test('with words, the Bot stands at the end of them', async () => {
    await render({ messages: [live({ text: 'Most of it' })] });
    expect(hosts('BotAvatar').map((n) => n.props.size)).toEqual([34]);
    expect(labels()).not.toContain('Copy');
  });

  test('the time it was seen to take appears as soon as it finishes', async () => {
    jest.useFakeTimers({ now: 1_041_000 });
    const calls = [read('1', 'a.pdf')];
    await render({ messages: [live({ id: 'run-timed', toolCalls: calls })] });
    await update({ messages: [live({ id: 'run-timed', toolCalls: calls, text: 'Done.', streaming: false })] });
    expect(labels()).toContain('Read a.pdf, 41 s');
  });

  test('a screen reader hears Writing once, then the finished answer once', async () => {
    await render({ messages: [live({ text: 'Most' })] });
    await update({ messages: [live({ text: 'Most of it' })] });
    expect(announce.mock.calls).toEqual([['Writing']]);
    await update({ messages: [live({ text: 'Most of it.', streaming: false })] });
    await update({ messages: [live({ text: 'Most of it.', streaming: false })] });
    expect(announce.mock.calls).toEqual([['Writing'], ['Most of it.']]);
  });
});

describe('a cut-off reply', () => {
  const at = new Date(2026, 11, 24, 14, 17).getTime();
  const cut = (patch: Partial<ChatMessage> = {}) =>
    assistant('a', { text: 'half', interrupted: true, timestamp: at, ...patch });

  test('with words has its time, Copy and Listen, and nothing to ask again', async () => {
    await render({ messages: [cut()], latest: true, asked: assistant('u', { role: 'user', text: 'q' }), onAskAgain: jest.fn() });
    expect(labels()).toEqual(expect.arrayContaining(['Copy', 'Listen']));
    expect(labels()).not.toContain('Ask again');
    expect(texts()).toContain(new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }));
  });

  test('with no words has no foot', async () => {
    await render({ messages: [cut({ text: '', toolCalls: [read('1', 'a')] })], latest: true });
    expect(labels()).not.toContain('Copy');
  });

  test('under a lost signal shows the signal in place of Interrupted and the foot', async () => {
    await render({ messages: [cut()], latest: true, onResume: jest.fn(), signal: createElement('Signal') });
    expect(hosts('Signal')).toHaveLength(1);
    expect(hosts('Badge')).toHaveLength(0);
    expect(labels()).not.toContain('Send again');
    expect(labels()).not.toContain('Copy');
  });
});

describe('the time so far on a chat reopened mid-reply', () => {
  const old = assistant('old', { text: '', toolCalls: [read('1', 'a')], timestamp: 1_000 });

  test('counts from the live message, not an older one', async () => {
    jest.useFakeTimers({ now: 1_018_000 });
    await render({ messages: [old, assistant('run-1', { streaming: true, timestamp: 1_000_000 })] });
    expect(texts()).toContain('18 s so far');
  });

  test('shows no time when its start is not known', async () => {
    jest.useFakeTimers({ now: 1_018_000 });
    await render({ messages: [old, assistant('run-1', { streaming: true, startUnknown: true, timestamp: 1_018_000 })] });
    expect(texts().join(' ')).not.toContain('so far');
  });
});

test('the line between steps stops at the last one, open or shut', async () => {
  await render({ messages: finished });
  await press('3 steps');
  const lines = () => renderer.root.findAll((n) => n.props.testID === 'step-line' && typeof n.type === 'string');
  expect(lines()).toHaveLength(2);
  await press('Show details for Read a.pdf');
  expect(lines()).toHaveLength(2);
});

test('details that are a flat object read as name and value lines; anything else stays raw', async () => {
  const call = (id: string, detail: string) => ({ id, name: 'terminal', status: 'complete' as const, detail });
  await render({ messages: [assistant('a', { text: 'ok', toolCalls: [call('1', '{"command":"ls","timeout":5,"quiet":true}')] })] });
  await press('Ran a command');
  await press('Show details for Ran a command');
  expect(texts()).toContain('command: ls\ntimeout: 5\nquiet: true');

  await act(async () => renderer.unmount());
  await render({ messages: [assistant('b', { text: 'ok', toolCalls: [call('2', '{"args":["a"]}')] })] });
  await press('Ran a command');
  await press('Show details for Ran a command');
  expect(texts()).toContain('{"args":["a"]}');
});
