jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import { createElement, useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useSessionLabels } from '@/hooks/use-session-labels';
import { clearSessionLabelsForGateway, loadSessionLabels, saveSessionLabels } from '@/lib/gateway/session-labels';

const seen: Record<string, ReturnType<typeof useSessionLabels>> = {};
function Probe({ name }: { name: string }) {
  const value = useSessionLabels();
  useEffect(() => {
    seen[name] = value;
  });
  return null;
}
let view: ReactTestRenderer;
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
afterEach(() => act(() => view.unmount()));

test('a rename shows everywhere at once, is stored, and keeps what was there', async () => {
  await saveSessionLabels({ 'gw:old': { pinned: true } });
  await act(async () => {
    view = create(createElement('root', null, createElement(Probe, { name: 'a' }), createElement(Probe, { name: 'b' })));
  });
  await act(async () => seen.a.update('gw:x', { label: 'Mine' }));
  expect(seen.b.labels['gw:x']).toEqual({ label: 'Mine' });
  await flush();
  expect(seen.b.labels['gw:old']).toEqual({ pinned: true });
  expect(await loadSessionLabels()).toEqual({ 'gw:old': { pinned: true }, 'gw:x': { label: 'Mine' } });
});

test('a deleted gateway’s labels are not written back', async () => {
  await saveSessionLabels({ 'gone:a': { pinned: true } });
  await act(async () => {
    view = create(createElement(Probe, { name: 'a' }));
  });
  await flush();
  await act(async () => clearSessionLabelsForGateway('gone'));
  await act(async () => seen.a.update('gw:x', { pinned: true }));
  await flush();
  expect(await loadSessionLabels()).not.toHaveProperty(['gone:a']);
  expect(seen.a.labels).not.toHaveProperty(['gone:a']);
});
