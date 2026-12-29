import { convertStreamError, settleInterruptedFromTurns } from '@/lib/gateway/message-reducer';
import { readChatFrames, turnFromMeta, turnSettlement } from '@/lib/gateway/turns';
import type { ChatMessage, GatewayProfile } from '@/lib/gateway/types';
import {
  effortAfterModelChange,
  effortForSend,
  keptEffort,
  withCarriedModel,
  withEffort,
} from '@/lib/usage/effort';
import {
  latestOutage,
  offeredPlans,
  outTitle,
  plansElsewhere,
  roomWords,
} from '@/lib/usage/carry';
import { quotaOfError, withHttpQuota } from '@/lib/usage/quota';
import type { UsageReading } from '@/lib/usage/types';

const NOW = new Date(2026, 11, 24, 12);

const reading = (claude = 38, go = 73, chatgptOut = true): UsageReading => ({
  readAt: NOW.toISOString(),
  plans: [
    {
      id: 'chatgpt',
      state: 'ok',
      limits: [{
        id: 'w', name: 'Week', percent: chatgptOut ? 100 : 10, minutes: 10080, out: chatgptOut,
        resetsAt: new Date(2026, 11, 26, 9).toISOString(),
      }],
    },
    { id: 'claude', state: 'ok', limits: [{ id: 'w', name: 'Week', percent: claude, minutes: 10080, out: false }] },
    { id: 'opencode-go', state: 'ok', limits: [{ id: 'm', name: 'Month', percent: go, minutes: 43200, out: false }] },
  ],
});

const ROWS = [
  { id: 'openai/gpt-6', providerId: 'openai', modelId: 'gpt-6', backendId: 'opencode', available: true },
  { id: 'opencode-go/kimi', providerId: 'opencode-go', modelId: 'kimi', backendId: 'opencode', available: true },
  { id: 'opus', backendId: 'claude-local', available: true, efforts: ['low', 'high'], defaultEffort: 'high' },
  { id: 'sonnet', backendId: 'claude-local', available: true },
];

describe('which plans a reply can carry on with', () => {
  test('only linked, ready plans this Bot’s models reach, most room first, never the one that ran out', () => {
    const offered = offeredPlans({ rows: ROWS, backendId: undefined, reading: reading(), outPlan: 'chatgpt' });
    expect(offered.map((plan) => plan.id)).toEqual(['claude', 'opencode-go']);
    expect(offered[0]?.room).toBe('62% of the week left');
    expect(offered[0]?.models.map((row) => row.id)).toEqual(['opus', 'sonnet']);
    expect(offered[1]?.room).toBe('27% of the month left');
  });

  test('a plan that is out, unreadable or signed out is left off, and so is a locked model', () => {
    const next = reading(100);
    next.plans[2] = { id: 'opencode-go', state: 'signed-out', limits: [] };
    expect(offeredPlans({ rows: ROWS, backendId: undefined, reading: next, outPlan: 'chatgpt' })).toEqual([]);
    const locked = ROWS.map((row) => (row.id === 'sonnet' || row.id === 'opus' ? { ...row, available: false } : row));
    expect(offeredPlans({ rows: locked, backendId: undefined, reading: reading(), outPlan: 'chatgpt' }).map((p) => p.id))
      .toEqual(['opencode-go']);
  });

  test('a plan only another tool reaches is named with that tool', () => {
    const rows = [
      { id: 'gpt-5', backendId: 'codex-local' },
      { id: 'opus', backendId: 'claude-local' },
      { id: 'haiku', backendId: 'claude-local' },
      { id: 'opencode-go/kimi', providerId: 'opencode-go', backendId: 'opencode-local', available: false },
    ];
    expect(plansElsewhere({ rows, backendId: 'codex-local', reading: reading(), outPlan: 'chatgpt' }))
      .toEqual([{ id: 'claude', room: '62% of the week left', left: 62, tools: ['claude-local'] }]);
    // What this tool can carry on with is not listed twice.
    expect(plansElsewhere({ rows, backendId: 'claude-local', reading: reading(), outPlan: 'chatgpt' })).toEqual([]);
  });

  test('the words for the room name the fullest limit', () => {
    expect(roomWords({ id: 'x', name: '5 hours', percent: 40, minutes: 300, out: false })).toBe('60% of these 5 hours left');
    expect(roomWords({ id: 'x', name: 'Day', percent: 99.6, out: false })).toBe('1% of the day left');
  });

  test('the title says when, from the failure first and then the plan’s own reading', () => {
    const own = reading();
    expect(outTitle('chatgpt', undefined, own, NOW, 'en-US')).toBe('ChatGPT is out until Saturday');
    expect(outTitle('chatgpt', new Date(2026, 11, 24, 16, 58).toISOString(), own, NOW, 'en-US'))
      .toBe('ChatGPT is out until 4:58 PM');
    expect(outTitle('chatgpt', new Date(2027, 0, 10).toISOString(), own, NOW, 'en-US'))
      .toBe('ChatGPT is out until Jan 10');
    expect(outTitle('claude', undefined, own, NOW, 'en-US')).toBe('Claude is out for now');
    expect(outTitle('claude', new Date(2026, 11, 20).toISOString(), null, NOW, 'en-US')).toBe('Claude is out for now');
  });
});

const failed = (turnId: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `run-${turnId}`,
  role: 'assistant',
  text: 'Error: plan spent',
  synthetic: 'error',
  outOfPlan: { turnId, planId: 'chatgpt' },
  ...extra,
});
const asked: ChatMessage = { id: 'u1', role: 'user', text: 'Why did the relay drop?' };

describe('the reply that can still be carried on', () => {
  test('is the newest one, with your message before it', () => {
    expect(latestOutage([asked, failed('t1')])?.outage.turnId).toBe('t1');
    expect(latestOutage([asked, failed('t1'), { id: 'n', role: 'system', text: 'a note' }])?.outage.turnId).toBe('t1');
  });

  test('is none once it was sent again or you wrote something new', () => {
    const resent: ChatMessage = { id: 'run-t2', role: 'assistant', text: '', streaming: true };
    expect(latestOutage([asked, failed('t1'), resent])).toBeNull();
    expect(latestOutage([asked, failed('t1'), { id: 'u2', role: 'user', text: 'hm' }])).toBeNull();
    expect(latestOutage([failed('t1')])).toBeNull();
  });
});

describe('what a failed turn keeps', () => {
  test('a stream’s error frame keeps the plan and the refill, and an old Gate’s keeps neither', async () => {
    const run = async (error: unknown) => {
      const result = await readChatFrames({
        response: {} as Response,
        transport: {
          streamSSE: async (_response: Response, onData: (data: string) => void) => {
            onData(JSON.stringify({ error }));
            return true;
          },
        } as never,
        callbacks: { onDelta: () => undefined },
      });
      return result;
    };
    const next = await run({ message: 'spent', code: 'backend_quota', planId: 'chatgpt', resetsAt: '2026-12-26T14:00:00Z' });
    expect(next.errorCode).toBe('backend_quota');
    expect(next.errorPlan).toEqual({ planId: 'chatgpt', resetsAt: '2026-12-26T14:00:00.000Z' });
    const old = await run({ message: 'spent', code: 'backend_quota' });
    expect(old.errorPlan).toEqual({});
    const odd = await run({ message: 'spent', code: 'backend_quota', planId: 'someone', resetsAt: 'soon' });
    expect(odd.errorPlan).toEqual({});
  });

  test('only a quota failure is read as one', () => {
    const quota = Object.assign(new Error('x'), { code: 'backend_quota', plan: { planId: 'claude' } });
    expect(quotaOfError(quota)).toEqual({ planId: 'claude' });
    expect(quotaOfError(Object.assign(new Error('x'), { code: 'backend_quota' }))).toEqual({});
    expect(quotaOfError(Object.assign(new Error('x'), { code: 'backend_error' }))).toBeNull();
    expect(quotaOfError(new Error('rate limit'))).toBeNull();
  });

  test('the bubble, or the note under kept words, carries it', () => {
    const streaming: ChatMessage = { id: 'run-t1', role: 'assistant', text: '', streaming: true, turnId: 't1' };
    const bare = convertStreamError([asked, streaming], 't1', 'spent', false, { turnId: 't1', planId: 'claude' });
    expect(bare[1]?.outOfPlan).toEqual({ turnId: 't1', planId: 'claude' });
    expect(bare[1]).toMatchObject({ text: 'spent', synthetic: 'error' });
    const kept = convertStreamError([asked, { ...streaming, text: 'half' }], 't1', 'spent', false, { turnId: 't1' });
    expect(kept[1]?.outOfPlan).toBeUndefined();
    expect(kept[2]).toMatchObject({ text: 'spent', outOfPlan: { turnId: 't1' } });
    expect(convertStreamError([asked, streaming], 't1', 'spent', false)[1]?.outOfPlan).toBeUndefined();
  });

  test('a turn read back from the journal keeps it too', () => {
    const meta = turnFromMeta({
      turnId: 't1',
      status: 'failed',
      model: 'gpt-6',
      error: { message: 'spent', code: 'backend_quota', planId: 'chatgpt' },
    });
    const settlement = turnSettlement(meta!);
    const [bubble] = settleInterruptedFromTurns(
      [{ id: 'run-t1', role: 'assistant', text: '', interrupted: true, turnId: 't1' }],
      [{ turnId: 't1', settlement: settlement as never }],
    );
    expect(bubble?.outOfPlan).toEqual({ turnId: 't1', planId: 'chatgpt', model: 'gpt-6' });
  });
});

const profile: GatewayProfile = { id: 'pc-a', name: 'A', url: 'http://x', createdAt: 0 };
const OPUS = ROWS[2]!;

describe('effort', () => {
  test('is kept for a Bot on its PC and dropped by clearing it', () => {
    const next = withEffort(profile, 'high', 'hermes', 'forge');
    expect(keptEffort(next, 'hermes', 'forge')).toBe('high');
    expect(keptEffort(next, 'hermes', 'muse')).toBeUndefined();
    expect(keptEffort(withEffort(next, undefined, 'hermes', 'forge'), 'hermes', 'forge')).toBeUndefined();
    expect(keptEffort(withEffort(profile, 'low', 'claude-local'), 'claude-local')).toBe('low');
  });

  test('stays on a model change when the new model has it, else that model’s default, else none', () => {
    expect(effortAfterModelChange('low', OPUS)).toBe('low');
    expect(effortAfterModelChange('max', OPUS)).toBe('high');
    expect(effortAfterModelChange('max', { id: 'm', efforts: ['low'] })).toBeUndefined();
    expect(effortAfterModelChange('low', ROWS[3]!)).toBeUndefined();
    expect(effortAfterModelChange(undefined, OPUS)).toBeUndefined();
  });

  test('goes on a turn only when that model’s row lists it', () => {
    expect(effortForSend(ROWS, 'opus', 'claude-local', 'high')).toBe('high');
    expect(effortForSend(ROWS, 'sonnet', 'claude-local', 'high')).toBeUndefined();
    expect(effortForSend(ROWS, 'opus', 'claude-local', 'max')).toBeUndefined();
    expect(effortForSend([], 'opus', 'claude-local', 'high')).toBeUndefined();
    expect(effortForSend(ROWS, undefined, 'claude-local', 'high')).toBeUndefined();
    expect(effortForSend(ROWS, 'opus', 'codex-local', 'high')).toBeUndefined();
  });
});

describe('what Carry on keeps', () => {
  const choice = { modelId: 'opus', providerId: 'anthropic', effort: 'low' };

  test('the Bot’s model and effort, without touching the chat’s own pick', () => {
    const next = withCarriedModel(profile, choice, 'claude-local', 'forge');
    expect(next.botModels).toEqual({ forge: 'opus' });
    expect(next.botEfforts).toEqual({ forge: 'low' });
    expect(next.providerId).toBeUndefined();
  });

  test('a direct chat also keeps the model’s owner, and no effort clears the old one', () => {
    const before = withEffort({ ...profile, providerId: 'openai' }, 'high', undefined);
    const next = withCarriedModel(before, { ...choice, effort: undefined }, undefined);
    expect(next.model).toBe('opus');
    expect(next.providerId).toBe('anthropic');
    expect(next.effort).toBeUndefined();
  });
});

describe('what a turn refused over HTTP keeps', () => {
  test('the plan in the body, when the code is a plan running out', () => {
    const body = JSON.stringify({ error: { code: 'backend_quota', planId: 'claude', message: 'spent' } });
    expect(quotaOfError(withHttpQuota(new Error('spent'), 'backend_quota', body))).toEqual({ planId: 'claude' });
    expect(quotaOfError(withHttpQuota(new Error('spent'), 'backend_quota', 'not json'))).toEqual({});
  });
});
