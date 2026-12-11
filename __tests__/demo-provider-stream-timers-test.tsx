import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { DemoGatewayProvider } from '@/context/demo-gateway-provider';
import {
  useChatSurface,
  useGateway,
  type GatewayContextValue,
} from '@/context/gateway-provider';
import { SHOWCASE_REPLIES } from '@/lib/demo/showcase-fleet';
import type { ChatMessage } from '@/lib/gateway/types';

// The ~650 ms think beat is a timer too: a Bot's second send must be refused
// while its reply is pending (DEMO-2), and Stop must cancel only that Bot's
// stream (DEMO-1).

jest.mock('@/lib/bot-avatar', () => ({ registerCrestFleet: jest.fn() }));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

/**
 * The newest committed transcript and the provider surface, captured through a
 * consumer that re-renders on every provider commit so the assertion reads
 * settled state, not the props closure of the render that scheduled the change.
 */
let latestMessages: ChatMessage[] = [];

function recordContexts(gateway: GatewayContextValue, chat: ReturnType<typeof useChatSurface>): null {
  latestMessages = chat.messages;
  captured.sendChatInput = gateway.sendChatInput;
  captured.stopStreaming = gateway.stopStreaming;
  captured.openBot = gateway.openBot;
  return null;
}

function Capture(): null {
  return recordContexts(useGateway(), useChatSurface());
}

const captured: {
  sendChatInput?: GatewayContextValue['sendChatInput'];
  stopStreaming?: GatewayContextValue['stopStreaming'];
  openBot?: GatewayContextValue['openBot'];
} = {};

function api() {
  if (!captured.sendChatInput || !captured.stopStreaming || !captured.openBot) {
    throw new Error('the demo provider has not mounted');
  }
  return captured as {
    sendChatInput: GatewayContextValue['sendChatInput'];
    stopStreaming: GatewayContextValue['stopStreaming'];
    openBot: GatewayContextValue['openBot'];
  };
}

let renderer: TestRenderer.ReactTestRenderer | null = null;

async function mount(): Promise<void> {
  await act(async () => {
    renderer = TestRenderer.create(
      <DemoGatewayProvider>
        <Capture />
      </DemoGatewayProvider>,
    );
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  latestMessages = [];
  delete captured.sendChatInput;
  delete captured.stopStreaming;
  delete captured.openBot;
});

afterEach(async () => {
  if (renderer) {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
  }
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('a second send during the think beat', () => {
  test('is refused, so one interval owns the reply', async () => {
    await mount();

    let first: string | undefined;
    await act(async () => {
      first = await api().sendChatInput('alpha');
    });
    expect(first).toBe('sent');

    let second: string | undefined;
    await act(async () => {
      second = await api().sendChatInput('beta');
    });
    // While the beat is pending there is no interval yet; the per-thread busy
    // guard must still refuse a rival reply (DEMO-2).
    expect(second).toBe('busy');

    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });

    expect(latestMessages.filter((message) => message.text === 'beta')).toEqual([]);
    expect(latestMessages.filter((message) => message.text === 'alpha')).toHaveLength(1);
  });
});

describe('Stop during the think beat', () => {
  test('cancels the pending reply instead of letting it stream after Stop', async () => {
    await mount();

    let pending: Promise<string> | undefined;
    await act(async () => {
      pending = api().sendChatInput('hi');
    });
    const reply = latestMessages.find((message) => message.id.startsWith('showcase-reply-'));
    expect(reply).toBeDefined();

    await act(async () => {
      await api().stopStreaming();
    });

    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });
    await act(async () => {
      await pending;
    });

    // The untouched timeout used to fire after Stop and grow the bubble even
    // though the operator had settled it (DEMO-1).
    const settled = latestMessages.find((message) => message.id === reply?.id);
    expect(settled?.text ?? '').toBe('');
    expect(settled?.streaming).toBe(false);
  });
});

describe('Bot stream isolation', () => {
  test("stopping Bot B leaves Bot A's captured transcript streaming to completion", async () => {
    await mount();

    await act(async () => {
      await api().openBot('aria');
    });
    await act(async () => {
      expect(await api().sendChatInput('A transcript')).toBe('sent');
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_100);
    });
    const ariaPartial = latestMessages.find(
      (message) => message.role === 'assistant' && message.streaming,
    );
    expect(ariaPartial?.text).toBeTruthy();

    await act(async () => {
      await api().openBot('forge');
    });
    await act(async () => {
      expect(await api().sendChatInput('B transcript')).toBe('sent');
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_100);
    });
    const forgePartial = latestMessages.find(
      (message) => message.role === 'assistant' && message.streaming,
    );
    expect(forgePartial?.text).toBeTruthy();

    await act(async () => {
      await api().stopStreaming();
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });

    const forgeTranscript = latestMessages;
    expect(forgeTranscript.some((message) => message.text === 'B transcript')).toBe(true);
    expect(forgeTranscript.some((message) => message.text === 'A transcript')).toBe(false);
    const forgeReply = forgeTranscript.find((message) => message.id === forgePartial?.id);
    expect(forgeReply?.streaming).toBe(false);
    expect(forgeReply?.text).toBe(forgePartial?.text);

    await act(async () => {
      await api().openBot('aria');
    });
    const ariaTranscript = latestMessages;
    expect(ariaTranscript.some((message) => message.text === 'A transcript')).toBe(true);
    expect(ariaTranscript.some((message) => message.text === 'B transcript')).toBe(false);
    const ariaReply = ariaTranscript.find((message) => message.id === ariaPartial?.id);
    expect(ariaReply?.text).toBe(SHOWCASE_REPLIES.aria);
    expect(ariaReply?.streaming).toBe(false);
  });
});
