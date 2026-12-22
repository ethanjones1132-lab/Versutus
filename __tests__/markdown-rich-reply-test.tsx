jest.mock('react-native-reanimated', () => ({
  Easing: { bezier: () => (value: number) => value, elastic: () => (value: number) => value },
}));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(async () => undefined) }));
jest.mock('expo-image', () => ({ Image: 'ExpoImage' }));
jest.mock('@/components/ui', () => ({ Divider: 'Divider' }));
jest.mock('@/components/chat/markdown/code-block', () => ({ CodeBlock: 'CodeBlock' }));

import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Dimensions } from 'react-native';

import { MarkdownImageContext } from '@/components/chat/markdown/markdown-image';
import { MarkdownText } from '@/components/chat/markdown/markdown-text';

const IMAGE = 'ExpoImage' as ElementType;

async function render(text: string, load?: (path: string) => Promise<string>): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(MarkdownImageContext.Provider, { value: load ?? null }, createElement(MarkdownText, { text })));
  });
  return renderer;
}

const shown = (renderer: ReactTestRenderer) => JSON.stringify(renderer.toJSON());
const pictures = (renderer: ReactTestRenderer) => renderer.root.findAllByType(IMAGE).map((node) => node.props.source.uri);

describe('tables in a reply', () => {
  it('draws every cell, header first', async () => {
    const out = shown(await render('| File | Lines |\n|---|---:|\n| a.ts | 12 |'));
    const places = ['File', 'Lines', 'a.ts', '12'].map((cell) => out.indexOf(`"${cell}"`));
    expect(places.every((place) => place >= 0)).toBe(true);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(out).not.toContain('|');
  });
});

describe('table column widths', () => {
  // Measured on web: 8px a character broke "November" and "Change" mid-word.
  it.each([1, 1.4])('leaves room for a column’s longest word, padding included, at font size %s', async (fontScale) => {
    const window = { width: 390, height: 844, scale: 3, fontScale };
    act(() => Dimensions.set({ window, screen: window }));
    const renderer = await render('| Change |\n|---|\n| November |');
    const widths = renderer.root
      .findAll((node) => (node.type as unknown) === 'Text')
      .map((node) => Object.assign({}, ...[node.props.style].flat(3).filter(Boolean)).width)
      .filter((width): width is number => typeof width === 'number');
    expect(widths.length).toBeGreaterThan(0);
    for (const width of widths) expect(width).toBeGreaterThanOrEqual(('November'.length * 9 + 2 * 8) * fontScale);
  });
});

describe('pictures in a reply', () => {
  it('draws an inline picture at once', async () => {
    expect(pictures(await render('![x](data:image/png;base64,AAAA)'))).toEqual(['data:image/png;base64,AAAA']);
  });

  it('asks before fetching one from the web, naming where it is from', async () => {
    const renderer = await render('![x](https://example.com/p.png?data=secret)');
    expect(pictures(renderer)).toEqual([]);
    expect(shown(renderer)).toContain('example.com');
    const button = renderer.root.find((node) => node.props.accessibilityRole === 'button' && typeof node.props.onPress === 'function');
    await act(async () => button.props.onPress());
    expect(pictures(renderer)).toEqual(['https://example.com/p.png?data=secret']);
  });

  it('fetches one that is a file on the PC through the thread’s loader', async () => {
    const load = jest.fn(async () => 'data:image/png;base64,BBBB');
    expect(pictures(await render('![x](out/a.png)', load))).toEqual(['data:image/png;base64,BBBB']);
    expect(load).toHaveBeenCalledWith('out/a.png');
  });

  it('names the file, and why, when it cannot be shown', async () => {
    const refused = await render('![x](out/a.png)', async () => { throw new Error('That picture is too large to show on the phone.'); });
    expect(shown(refused)).toContain('out/a.png');
    expect(shown(refused)).toContain('too large');
    expect(shown(await render('![x](out/a.png)'))).toContain('out/a.png');
    expect(pictures(await render('![x](javascript:alert(1))'))).toEqual([]);
  });
});
