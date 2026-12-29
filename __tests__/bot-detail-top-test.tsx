/** The top of a Bot's details: who it is, the few facts that matter, and what you can do with it. */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BotDetailSheet, type BotDetailSheetProps } from '@/components/chat/bot-detail-sheet';
import type { PublicBot } from '@/lib/gateway/bots';

jest.mock('@/constants/tokens', () => ({
  FontFamily: {},
  Radius: {},
  Spacing: { one: 4, two: 8, three: 16, four: 24, five: 32 },
}));
jest.mock('@/components/ui', () => new Proxy({}, { get: (_t, key) => (typeof key === 'string' && key !== '__esModule' ? key : undefined) }));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/bots/bot-card', () => ({ CardLight: () => null }));
jest.mock('@/components/bots/this-week', () => ({ ThisWeek: () => null }));
jest.mock('@/components/chat/bot-approval-policy', () => ({ BotApprovalPolicyRow: () => null }));
jest.mock('@/components/chat/bot-memory-pane', () => ({ BotMemoryPane: () => null }));
jest.mock('@/lib/haptics', () => ({ haptics: { selection: () => Promise.resolve(), success: () => Promise.resolve() } }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const writer: PublicBot = {
  id: 'writer',
  displayName: 'Writer',
  routable: true,
  description: 'Drafts the release notes.',
  runtime: 'opencode',
  model: { default: 'hy4-flash', provider: 'opencode-go' },
};
let renderer: ReactTestRenderer;
async function open(patch: Partial<BotDetailSheetProps> = {}) {
  const props: BotDetailSheetProps = {
    bot: writer,
    onClose: jest.fn(),
    onMessage: jest.fn(),
    onMakeDefault: jest.fn(),
    onTogglePin: jest.fn(),
    onChangeLook: jest.fn(),
    next: 'Inbox sweep, in 3 h',
    ...patch,
  };
  await act(async () => {
    renderer = create(createElement(BotDetailSheet, props));
  });
  return props;
}
const texts = () => renderer.root.findAllByType('Text' as never).map((node) => [node.props.children].flat().join(''));
const button = (label: string) =>
  renderer.root.findAll((node) => node.props?.accessibilityLabel === label && typeof node.props?.onPress === 'function')[0];
afterEach(() => act(() => renderer.unmount()));

test('the facts are the model, where it runs and what is next', async () => {
  await open();
  const said = texts();
  for (const [name, value] of [['Model', 'hy4-flash'], ['Runs on', 'OpenCode'], ['Next', 'Inbox sweep, in 3 h']]) {
    expect(said[said.indexOf(name) + 1]).toBe(value);
  }
});

test('a model picked for this Bot on the phone is the one named, not the PC’s setting', async () => {
  await open({ picked: { [writer.id]: 'openai/gpt-5', other: 'nope' } });
  const said = texts();
  expect(said[said.indexOf('Model') + 1]).toBe('openai/gpt-5');
  expect(said[said.indexOf('Model pin') + 1]).toBe('hy4-flash · opencode-go');
});

test('an unpinned Hermes Bot says so in words, and unread routines are not called empty', async () => {
  await open({ bot: { id: 'scout', displayName: 'Scout', routable: true }, next: undefined });
  const said = texts();
  expect(said[said.indexOf('Model') + 1]).toBe('Gateway default');
  expect(said[said.indexOf('Runs on') + 1]).toBe('Hermes');
  expect(said).not.toContain('Next');
});

test('message, make default, pin and change look each do their one thing', async () => {
  const props = await open();
  for (const [label, act_] of [
    ['Message Writer', props.onMessage],
    ['Make default', props.onMakeDefault],
    ['Pin', props.onTogglePin],
    ['Change look', props.onChangeLook],
  ] as const) {
    await act(async () => button(label).props.onPress());
    expect(act_).toHaveBeenCalledTimes(1);
  }
});

test('the default Bot says it opens first, and a pinned one can be unpinned', async () => {
  await open({ isDefault: true, pinned: true });
  expect(button('Make default')).toBeUndefined();
  expect(texts()).toContain('Opens first');
  // Its place is kept, so Pin does not slide under the finger that chose it.
  expect(texts()).toContain('Default');
  expect(button('Unpin')).toBeDefined();
});

test('a Bot that needs setup cannot be messaged or made default', async () => {
  await open({ bot: { ...writer, routable: false } });
  expect(button('Message Writer')).toBeUndefined();
  expect(button('Make default')).toBeUndefined();
  expect(button('Change look')).toBeDefined();
});

test('a choice the phone could not keep says why', async () => {
  await open({ choiceNotice: 'You can pin four Bots. Unpin one first.' });
  expect(texts()).toContain('You can pin four Bots. Unpin one first.');
});

test('time spent today is a fact when there is some, and no row when there is none', async () => {
  await open({ today: '12 min from this phone' });
  const said = texts();
  expect(said[said.indexOf('Today') + 1]).toBe('12 min from this phone');
  act(() => renderer.unmount());
  await open();
  expect(texts()).not.toContain('Today');
});

const sheet = () => renderer.root.findByType('BaseSheet' as never);

test('the Bot stands on the sheet itself: a 96 dp figure, its name, its words', async () => {
  await open();
  expect(sheet().props.title).toBe('Writer');
  expect(sheet().props.note).toBe('Drafts the release notes.');
  expect(sheet().props.hero.props).toMatchObject({ botId: 'writer', size: 96 });
  // No second lit panel, and no second figure, inside the sheet.
  expect(renderer.root.findAllByType('BotAvatar' as never)).toHaveLength(0);
  act(() => renderer.unmount());
  await open({ bot: { ...writer, description: undefined } });
  expect(sheet().props.note).toBe('No description yet.');
});

test('a long description is read in the body, where it can scroll', async () => {
  const long = 'Reads every change and says what it breaks. '.repeat(6).trim();
  await open({ bot: { ...writer, description: long } });
  expect(sheet().props.note).toBeUndefined();
  expect(texts()).toContain(long);
});

test('labels are sentence case, and the pin and routing are rows like the model', async () => {
  await open();
  const said = texts();
  expect(said).toContain('Soul');
  for (const shout of ['SOUL', 'MODEL PIN', 'ROUTING', 'PROFILE ID']) expect(said).not.toContain(shout);
  expect(said[said.indexOf('Model pin') + 1]).toMatch(/uses the gateway default|hy4-flash/);
  expect(said[said.indexOf('Routing') + 1]).toBe('Routable');
  expect(said[said.indexOf('Profile id') + 1]).toBe('writer');
});
