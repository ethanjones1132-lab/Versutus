import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { SendSheet } from '@/components/tools/send-sheet';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockFetch = jest.fn();
const mockPickFile = jest.fn();
const mockPickPhoto = jest.fn();
const mockBytes = jest.fn(async () => new Uint8Array([1, 2, 3]));
const mockTools = {
  connected: true,
  offline: 'Can’t reach Home PC',
  mine: [
    { environmentId: 'folder:aaa', root: 0, label: 'notes-app', path: 'C:\\work\\notes-app' },
    { environmentId: 'folder:bbb', root: 0, label: 'receipts', path: 'C:\\work\\receipts' },
  ],
};

jest.mock('expo-document-picker', () => ({ getDocumentAsync: (...args: unknown[]) => mockPickFile(...args) }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: (...args: unknown[]) => mockPickPhoto(...args) }));
jest.mock('expo-file-system', () => ({
  File: class {
    size = 3;
    bytes = () => mockBytes();
  },
}));
jest.mock('@/components/tools/tool-controls', () => ({ SHEET_PAD: 22 }));
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => ({ gatewayFetch: mockFetch }) }));
jest.mock('@/context/tools-provider', () => ({ useTools: () => mockTools }));
jest.mock('@/components/tools/button-sheet', () => ({ AddFolder: () => 'add-folder' }));
jest.mock('@/components/ui', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const Native = jest.requireActual<typeof import('react-native')>('react-native');
  return {
    Text: Native.Text,
    BaseSheet: (props: { children?: ReactNode }) => React.createElement(Native.View, null, props.children),
    Button: (props: { label: string; onPress: () => void; disabled?: boolean }) =>
      React.createElement(Native.Pressable, { testID: props.label, onPress: props.onPress, disabled: props.disabled },
        React.createElement(Native.Text, null, props.label)),
  };
});

const onSent = jest.fn();
const onClose = jest.fn();
let tree: ReactTestRenderer;
const said = () => JSON.stringify(tree.toJSON()).replaceAll('","', '');
const find = (label: string) => tree.root.findAll((node: ReactTestInstance) => node.props.testID === label)[0];
const press = async (label: string) => { await act(async () => { await find(label).props.onPress(); }); };
const draw = async () => {
  await act(async () => { tree = create(createElement(SendSheet, { onSent, onClose })); });
};
const answer = (body: unknown, status = 201) => ({ ok: status < 400, status, json: async () => body });
const file = (over: Record<string, unknown> = {}) => ({
  canceled: false, assets: [{ uri: 'file:///cache/a', name: 'list (1).txt', size: 3, ...over }],
});

beforeEach(() => {
  jest.clearAllMocks();
  mockTools.connected = true;
  mockPickFile.mockResolvedValue(file());
  mockPickPhoto.mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///cache/p', fileName: null, mimeType: 'image/png', fileSize: 3 }] });
  mockFetch.mockResolvedValue(answer({ name: 'list (1).txt', folder: 'receipts', size: 3 }));
});
afterEach(async () => { await act(async () => tree.unmount()); });

test('a small file is sized in KB, never as nothing', async () => {
  mockPickFile.mockResolvedValue(file({ size: 22 }));
  await draw();
  await press('Choose a file');
  expect(said()).toContain('1 KB');
  mockPickFile.mockResolvedValue(file({ size: 300 * 1024 }));
  await press('Choose something else');
  await press('Choose a file');
  expect(said()).toContain('300 KB');
});

test('a picked file goes into the chosen folder, and the sheet says where', async () => {
  await draw();
  await press('Choose a file');
  expect(said()).toContain('list (1).txt');
  await press('receipts');
  await press('Send');
  const [path, init] = mockFetch.mock.calls[0];
  expect(path).toBe('/v1/folders/bbb/files?name=list%20(1).txt');
  expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/octet-stream' } });
  expect(init.body).toEqual(new Uint8Array([1, 2, 3]));
  expect(onSent).toHaveBeenCalledWith('Sent to receipts as list (1).txt');
});

test('a photo with no name of its own is called by what it is, and is not recompressed', async () => {
  await draw();
  await press('Choose a photo');
  expect(mockPickPhoto).toHaveBeenCalledWith({ mediaTypes: ['images'], quality: 1 });
  await press('Send');
  expect(mockFetch.mock.calls[0][0]).toBe('/v1/folders/aaa/files?name=photo.png');
});

test('over 25 MB is said before anything is read', async () => {
  mockPickFile.mockResolvedValue(file({ size: 26 * 1024 * 1024 }));
  await draw();
  await press('Choose a file');
  expect(said()).toContain('over 25 MB');
  expect(find('Send')).toBeUndefined();
  expect(mockBytes).not.toHaveBeenCalled();
});

test('the PC’s refusal is told in its words, and the pick stays for another go', async () => {
  mockFetch.mockResolvedValue(answer({ error: { message: 'That folder does not exist.' } }, 404));
  await draw();
  await press('Choose a file');
  await press('Send');
  expect(said()).toContain('That folder does not exist.');
  expect(find('Send')).toBeDefined();
  expect(onSent).not.toHaveBeenCalled();
});

test('a lost line does not claim it never arrived', async () => {
  mockFetch.mockRejectedValue(new TypeError('Network request failed'));
  await draw();
  await press('Choose a file');
  await press('Send');
  expect(said()).toContain('Couldn’t tell whether it arrived. Look in the folder before sending it again.');
});

test('stopping ends the send', async () => {
  let signal!: AbortSignal;
  mockFetch.mockImplementation((_path: string, init: RequestInit) => new Promise((_resolve, reject) => {
    signal = init.signal as AbortSignal;
    signal.addEventListener('abort', () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })));
  }));
  await draw();
  await press('Choose a file');
  await act(async () => { void find('Send').props.onPress(); });
  expect(said()).toContain('Sending…');
  await press('Stop');
  expect(signal.aborted).toBe(true);
  expect(said()).toContain('Stopped. If it had already arrived, it is in the folder.');
});

test('away from the PC nothing is read or sent', async () => {
  await draw();
  await press('Choose a file');
  mockTools.connected = false;
  await press('Send');
  expect(said()).toContain('Can’t reach Home PC');
  expect(mockFetch).not.toHaveBeenCalled();
});

test('with no folders yet, it offers to add one', async () => {
  const mine = mockTools.mine;
  mockTools.mine = [];
  await draw();
  expect(said()).toContain('add-folder');
  expect(find('Choose a file')).toBeUndefined();
  mockTools.mine = mine;
});
