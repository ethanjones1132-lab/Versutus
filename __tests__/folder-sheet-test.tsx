jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('@/components/ui/BaseSheet', () => ({
  BaseSheet: ({ children, title, note }: any) => {
    const { View, Text } = require('react-native');
    return <View><Text>{title}</Text><Text>{note}</Text>{children}</View>;
  },
}));

import React from 'react';
import renderer, { act } from 'react-test-renderer';

import { FolderSheet } from '@/components/work/folder-sheet';

const folders = [
  { id: null, name: 'Versutus', path: 'C:\\Projects\\Versutus', there: true, chats: 2 },
  { id: 'abc', name: 'orchard-shop', path: 'C:\\Projects\\orchard-shop', there: true, chats: 1 },
  { id: 'gone', name: 'recipes', path: 'C:\\Projects\\recipes', there: false, chats: 0 },
];

const words = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAll((node) => String(node.type) === 'Text').flatMap((node) => [node.props.children].flat()).join(' ');

test('the sheet lists only allowed folders, the chosen one large, and a missing one in amber', () => {
  const onChoose = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <FolderSheet visible bot="Claude Code" folders={folders} value="abc" onChoose={onChoose} onClose={jest.fn()} />,
    );
  });
  const text = words(tree);
  expect(text).toContain('Work in');
  expect(text).toContain('Claude Code reads and changes files here');
  expect(text).toContain('orchard-shop');
  expect(text).toContain('Not on this PC any more');
  const buttons = tree.root.findAll((node) => node.props.accessibilityRole === 'button');
  const missing = buttons.find((node) => node.props.accessibilityState?.disabled === true);
  expect(missing).toBeDefined();
  act(() => missing!.props.onPress());
  expect(onChoose).not.toHaveBeenCalled();
  const chosen = buttons.find((node) => node.props.accessibilityState?.selected === true);
  expect(chosen?.props.accessibilityLabel).toBe('Works in orchard-shop. Change folder.');
});

test('choosing an allowed folder sends its id, and Add a folder is offered', () => {
  const onChoose = jest.fn();
  const onAdd = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <FolderSheet visible bot="Claude Code" folders={folders} value={null} onChoose={onChoose} onClose={jest.fn()} onAdd={onAdd} />,
    );
  });
  const add = tree.root.findAll((node) => node.props.accessibilityLabel === 'Add a folder')[0];
  expect(add).toBeDefined();
  act(() => add.props.onPress());
  expect(onAdd).toHaveBeenCalledTimes(1);
  const usual = tree.root.findAll((node) => node.props.accessibilityLabel === 'Works in Versutus. Change folder.')[0];
  act(() => usual.props.onPress());
  expect(onChoose).toHaveBeenCalledWith(null);
});
