import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Platform, TextInput } from 'react-native';
// By file name: this platform's jest preset would pick the SwiftUI field.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { TextField } = require('../src/components/ui/TextField.tsx') as typeof import('@/components/ui/TextField');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({}) }));

const os = Platform.OS;
afterEach(() => { Platform.OS = os; });

test.each(['android', 'web'] as const)('a field told to submit keeps its focus on %s', (platform) => {
  Platform.OS = platform;
  let view!: ReactTestRenderer;
  act(() => { view = create(createElement(TextField, { value: '', onChangeText: jest.fn(), submitBehavior: 'submit' })); });
  const input = view.root.findByType(TextInput as unknown as ElementType);
  expect(input.props.submitBehavior).toBe('submit');
  // react-native-web still reads the older prop.
  expect(input.props.blurOnSubmit).toBe(platform === 'web' ? false : undefined);
  act(() => view.unmount());
});
