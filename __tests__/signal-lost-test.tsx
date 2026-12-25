// What the half answer says when the signal drops.

jest.mock('@/components/chat/reply/reply-figure', () => ({ BotFigureAt: 'BotFigureAt' }));
jest.mock('@/constants/tokens', () => ({ FontFamily: { serif: 'serif' } }));
jest.mock('@/components/ui', () => ({ PressableScale: 'PressableScale', Text: 'Text' }));
jest.mock('@/lib/haptics', () => ({ haptics: { light: jest.fn(async () => undefined) } }));

import { createElement, type ComponentProps, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { SignalLost } from '@/components/chat/reply/signal-lost';

let renderer: ReactTestRenderer;
const render = async (props: Partial<ComponentProps<typeof SignalLost>>) => {
  await act(async () => {
    renderer = create(createElement(SignalLost, { botName: 'Juno', pcName: 'Ethanspc', held: false, ...props }));
  });
};
const text = () =>
  renderer.root
    .findAllByType('Text' as ElementType)
    .map((n) => [n.props.children].flat().join(''))
    .join(' | ');
const sendAgain = () => renderer.root.findAll((n) => n.props.accessibilityLabel === 'Send again' && (n.type as unknown) === 'PressableScale');

test('where the Gate holds the reply it says the work goes on, with nothing to resend', async () => {
  await render({ held: true, phoneOffline: true, onSendAgain: jest.fn() });
  expect(text()).toContain('Your phone is offline');
  expect(text()).toContain('Juno keeps going on Ethanspc');
  expect(sendAgain()).toHaveLength(0);
});

test('where nothing holds it, it says the connection dropped and offers Send again', async () => {
  const onSendAgain = jest.fn();
  await render({ onSendAgain });
  expect(text()).toContain('Can’t reach Ethanspc');
  expect(text()).toContain('The connection dropped');
  expect(text()).not.toContain('keeps going');
  await act(async () => sendAgain()[0].props.onPress());
  expect(onSendAgain).toHaveBeenCalledTimes(1);
});
