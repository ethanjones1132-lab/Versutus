import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PlanOut, type PlanOutProps } from '@/components/chat/plan-out';
import type { UsageReading } from '@/lib/usage/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/brand/versutus-mark', () => ({ VersutusMark: 'VersutusMark' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#6dccc9', to: '#14505a' } }) }));
jest.mock('@/lib/haptics', () => ({ haptics: { light: jest.fn(), selection: jest.fn() } }));
jest.mock('@/components/ui', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return {
    Text: 'Text',
    Icon: 'Icon',
    PressableScale: 'PressableScale',
    BaseSheet: ({ visible, title, note, children, footer, onBack, onClose }: {
      visible: boolean; title?: string; note?: string; children: ReactNode; footer?: ReactNode;
      onBack?: () => void; onClose?: () => void;
    }) => (visible ? React.createElement('BaseSheet', { title, note, onBack, onClose }, children, footer) : null),
  };
});

const NOW = new Date(2026, 11, 24, 12);

const reading = (claude = 38): UsageReading => ({
  readAt: NOW.toISOString(),
  plans: [
    {
      id: 'chatgpt',
      state: 'ok',
      limits: [{ id: 'w', name: 'Week', percent: 100, minutes: 10080, out: true, resetsAt: new Date(2026, 11, 26, 9).toISOString() }],
    },
    { id: 'claude', state: 'ok', limits: [{ id: 'w', name: 'Week', percent: claude, minutes: 10080, out: false }] },
  ],
});

const ROWS = [
  { id: 'opus', backendId: 'claude-local', efforts: ['low', 'medium', 'high'], defaultEffort: 'high', description: 'Everyday, complex work' },
  { id: 'fable', backendId: 'claude-local', efforts: ['low', 'high'], defaultEffort: 'low' },
  { id: 'haiku', backendId: 'claude-local' },
];

let count = 0;
function props(extra: Partial<PlanOutProps> = {}): PlanOutProps {
  count += 1;
  return {
    outage: { turnId: `t${count}`, planId: 'chatgpt' },
    gatewayId: 'pc-a',
    botId: 'forge',
    botName: 'Forge',
    backendId: undefined,
    reading: reading(),
    ready: true,
    loadRows: jest.fn(async () => ROWS),
    keptEffort: undefined,
    focused: true,
    blocked: false,
    ask: 0,
    onCarryOn: jest.fn(async () => 'sent' as const),
    onTellMe: jest.fn(async () => 'You’ll be told when it refills.'),
    now: () => NOW,
    locale: 'en-US',
    ...extra,
  };
}

async function settle() {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

async function mount(value: PlanOutProps) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(PlanOut, value));
  });
  await settle();
  return renderer;
}

const sheets = (r: ReactTestRenderer) => r.root.findAll((n) => (n.type as unknown) === 'BaseSheet');
const said = (r: ReactTestRenderer) => JSON.stringify(r.toJSON());
const button = (r: ReactTestRenderer, label: string) =>
  r.root.findAll((n) => typeof n.type === 'string' && n.props.accessibilityLabel === label)[0]!;
async function press(r: ReactTestRenderer, label: string) {
  await act(async () => { button(r, label).props.onPress(); });
  await settle();
}

describe('the sheet for a plan that is out', () => {
  test('opens once by itself, with the first plan chosen and its model and effort', async () => {
    const value = props();
    const first = await mount(value);
    expect(sheets(first)).toHaveLength(1);
    expect(sheets(first)[0]!.props.title).toBe('ChatGPT is out until Saturday');
    expect(sheets(first)[0]!.props.note).toBe('Your message is safe. Carry on with another plan.');
    expect(said(first)).toContain('62% of the week left');
    expect(said(first)).toContain('opus');
    expect(said(first)).toContain('High');
    await act(async () => { sheets(first)[0]!.props.onClose(); });
    expect(sheets(first)).toHaveLength(0);
    // After a reload the same reply is remembered.
    act(() => first.unmount());
    const again = await mount(value);
    expect(sheets(again)).toHaveLength(0);
    // Its line still reopens it.
    await act(async () => { again.update(createElement(PlanOut, { ...value, ask: 1 })); });
    await settle();
    expect(sheets(again)).toHaveLength(1);
  });

  test('waits for the reading, stays shut over another sheet or off screen, and for an old Gate', async () => {
    const waiting = props({ ready: false });
    const r = await mount(waiting);
    expect(sheets(r)).toHaveLength(0);
    await act(async () => { r.update(createElement(PlanOut, { ...waiting, ready: true, blocked: true })); });
    await settle();
    expect(sheets(r)).toHaveLength(0);
    await act(async () => { r.update(createElement(PlanOut, { ...waiting, ready: true, focused: false })); });
    await settle();
    expect(sheets(r)).toHaveLength(0);
    await act(async () => { r.update(createElement(PlanOut, { ...waiting, ready: true })); });
    await settle();
    expect(sheets(r)).toHaveLength(1);

    const old = await mount(props({ reading: null }));
    expect(sheets(old)).toHaveLength(0);
    const unnamed = await mount(props({ outage: { turnId: 'x1' } }));
    expect(sheets(unnamed)).toHaveLength(0);
  });

  test('a Gate that names no plan is read from the model that was sent', async () => {
    const r = await mount(props({ outage: { turnId: 'x2', model: 'opus' }, backendId: 'claude-local' }));
    expect(sheets(r)[0]!.props.title).toBe('Claude is out for now');
  });

  test('switching PC closes the sheet and shows none of the old numbers', async () => {
    const value = props();
    const r = await mount(value);
    expect(sheets(r)).toHaveLength(1);
    await act(async () => { r.update(createElement(PlanOut, { ...value, gatewayId: 'pc-b', reading: null })); });
    await settle();
    expect(sheets(r)).toHaveLength(0);
    expect(said(r)).not.toContain('62%');
  });

  test('room on another tool is named, with nothing to press', async () => {
    const value = props({
      backendId: 'codex-local',
      toolName: (id: string) => (id === 'claude-local' ? 'Claude Code' : id),
    });
    const r = await mount(value);
    expect(button(r, 'Carry on')).toBeUndefined();
    expect(said(r)).toContain('Claude, 62% of the week left, in Claude Code.');
    expect(said(r)).toContain('A chat there uses it.');
  });

  test('with no plan to offer there is only Tell me then', async () => {
    const value = props({ reading: reading(100) });
    const r = await mount(value);
    expect(sheets(r)[0]!.props.note).toBe('Your message is safe.');
    expect(button(r, 'Carry on')).toBeUndefined();
    await press(r, 'Tell me then');
    expect(value.onTellMe).toHaveBeenCalledTimes(1);
    expect(said(r)).toContain('You’ll be told when it refills.');
  });

  test('a double tap on Carry on sends once, even when the plan has refilled meanwhile', async () => {
    let done!: (value: 'sent') => void;
    const onCarryOn = jest.fn(() => new Promise<'sent'>((resolve) => { done = resolve; }));
    const value = props({ onCarryOn });
    const r = await mount(value);
    const refilled = reading();
    refilled.plans[0]!.limits[0] = { id: 'w', name: 'Week', percent: 0, minutes: 10080, out: false };
    await act(async () => { r.update(createElement(PlanOut, { ...value, reading: refilled })); });
    await act(async () => {
      button(r, 'Carry on').props.onPress();
      button(r, 'Carry on').props.onPress();
    });
    expect(onCarryOn).toHaveBeenCalledTimes(1);
    expect(onCarryOn).toHaveBeenCalledWith({ modelId: 'opus', providerId: undefined, effort: 'high' });
    await act(async () => { done('sent'); });
    await settle();
    expect(sheets(r)).toHaveLength(0);
  });

  test('a model that cannot be set keeps the sheet open and says so', async () => {
    const value = props({ onCarryOn: jest.fn(async () => 'failed' as const) });
    const r = await mount(value);
    await press(r, 'Carry on');
    expect(sheets(r)).toHaveLength(1);
    expect(said(r)).toContain('That model could not be set, so nothing was sent.');
  });

  test('Model opens a second page; effort follows the model; back keeps the choice', async () => {
    const value = props({ keptEffort: 'medium' });
    const r = await mount(value);
    await press(r, 'Model, opus');
    expect(sheets(r)[0]!.props.title).toBe('Claude');
    expect(sheets(r)[0]!.props.note).toBe('Included in your plan, 62% of the week left');
    expect(said(r)).toContain('Everyday, complex work');
    // medium is not on fable, so fable’s default is taken.
    await press(r, 'fable');
    expect(said(r)).toContain('"Low"');
    await press(r, 'Use fable');
    expect(sheets(r)[0]!.props.title).toBe('ChatGPT is out until Saturday');
    await press(r, 'Model, fable');
    await act(async () => { sheets(r)[0]!.props.onBack(); });
    await press(r, 'Carry on');
    expect(value.onCarryOn).toHaveBeenCalledWith({ modelId: 'fable', providerId: undefined, effort: 'low' });
  });

  test('a model with no efforts shows no row and sends none', async () => {
    const value = props({ keptEffort: 'high' });
    const r = await mount(value);
    await press(r, 'Model, opus');
    await press(r, 'haiku');
    expect(said(r)).not.toContain('Faster');
    await press(r, 'Use haiku');
    await press(r, 'Carry on');
    expect(value.onCarryOn).toHaveBeenCalledWith({ modelId: 'haiku', providerId: undefined, effort: undefined });
  });
});
