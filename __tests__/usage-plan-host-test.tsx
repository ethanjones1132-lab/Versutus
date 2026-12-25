import { createElement } from 'react';
import { act, create } from 'react-test-renderer';

import { PlanOutHost, type PlanOutHostProps } from '@/components/chat/plan-out-host';
import type { PlanOutProps } from '@/components/chat/plan-out';
import type { ChatMessage } from '@/lib/gateway/types';

const mockKeep = jest.fn(async () => true);
const mockSave = jest.fn(async (next: unknown) => next);
let mockBlocked = false;
let mockSheet: PlanOutProps | null = null;

jest.mock('@/components/chat/plan-out', () => ({
  PlanOut: (props: PlanOutProps) => {
    mockSheet = props;
    return null;
  },
}));
jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => ({
    activeGateway: { id: 'pc-a' },
    chatModel: { effort: 'low', rows: async () => [], keep: mockKeep, keepEffort: jest.fn() },
    activityFeed: {
      readUsageAlerts: async () => ({ nearlyOut: true, runsOutEarly: false, refilled: false, newWeek: false }),
      saveUsageAlerts: mockSave,
    },
  }),
}));
jest.mock('@/hooks/use-plan-reading', () => ({ usePlanReading: () => ({ reading: null, status: 'idle', busy: false }) }));
jest.mock('@/lib/notifications/push-registration', () => ({ notificationsBlocked: async () => mockBlocked }));
jest.mock('@/lib/gateway/model-selection', () => ({ scopeModelsToBackend: (rows: unknown[]) => rows }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const asked: ChatMessage = { id: 'u1', role: 'user', text: 'Why did the relay drop?' };
const failed: ChatMessage = {
  id: 'run-t1', role: 'assistant', text: 'Error: spent', synthetic: 'error', outOfPlan: { turnId: 't1' },
};
const choice = { modelId: 'opus', effort: 'low' };

function mount(transcript: ChatMessage[], extra: Partial<PlanOutHostProps> = {}) {
  const onResume = jest.fn();
  act(() => {
    create(createElement(PlanOutHost, {
      outage: { turnId: 't1' },
      botId: 'forge',
      backendId: undefined,
      model: 'gpt-6',
      focused: true,
      blocked: false,
      ask: 0,
      canResume: true,
      messages: () => transcript,
      onResume,
      ...extra,
    }));
  });
  return onResume;
}

beforeEach(() => {
  mockKeep.mockClear();
  mockKeep.mockImplementation(async () => true);
  mockSave.mockClear();
  mockBlocked = false;
});

test('Carry on keeps the choice, then sends the kept message once through Send again', async () => {
  const onResume = mount([asked, failed]);
  expect(mockSheet!.outage.model).toBe('gpt-6');
  await expect(mockSheet!.onCarryOn(choice)).resolves.toBe('sent');
  expect(mockKeep).toHaveBeenCalledWith(choice);
  expect(onResume).toHaveBeenCalledTimes(1);
  expect(onResume).toHaveBeenCalledWith(failed);
});

test('a model that could not be set sends nothing', async () => {
  mockKeep.mockImplementation(async () => false);
  const onResume = mount([asked, failed]);
  await expect(mockSheet!.onCarryOn(choice)).resolves.toBe('failed');
  expect(onResume).not.toHaveBeenCalled();
});

test('a reply already sent again, or a busy chat, is left alone', async () => {
  const resent = mount([asked, failed, { id: 'run-t2', role: 'assistant', text: '', streaming: true }]);
  await expect(mockSheet!.onCarryOn(choice)).resolves.toBe('gone');
  const busy = mount([asked, failed], { canResume: false });
  await expect(mockSheet!.onCarryOn(choice)).resolves.toBe('gone');
  expect(mockKeep).not.toHaveBeenCalled();
  expect(resent).not.toHaveBeenCalled();
  expect(busy).not.toHaveBeenCalled();
});

test('sent again while the model was being saved, nothing more is sent', async () => {
  const transcript = [asked, failed];
  mockKeep.mockImplementation(async () => {
    transcript.push({ id: 'u2', role: 'user', text: 'again' });
    return true;
  });
  const onResume = mount(transcript);
  await expect(mockSheet!.onCarryOn(choice)).resolves.toBe('gone');
  expect(onResume).not.toHaveBeenCalled();
});

test('Tell me then turns on the full-plan alert and says so', async () => {
  mount([asked, failed]);
  await expect(mockSheet!.onTellMe()).resolves.toBe('You’ll be told when a full plan refills.');
  expect(mockSave).toHaveBeenCalledWith({ nearlyOut: true, runsOutEarly: false, refilled: true, newWeek: false });
  mockBlocked = true;
  mockSave.mockClear();
  await expect(mockSheet!.onTellMe()).resolves.toContain('Notifications are off');
  expect(mockSave).not.toHaveBeenCalled();
});
