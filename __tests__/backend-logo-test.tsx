/** Which tool a backend is, and the mark that names it. */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { BackendLogo } from '@/components/brand/backend-logo';
import { Palette } from '@/constants/tokens';
import { backendBrand } from '@/lib/gateway/backend-brand';

jest.mock('react-native-reanimated', () => ({ Easing: { bezier: () => 0, elastic: () => 0 } }));
jest.mock('react-native-svg', () => ({ __esModule: true, default: 'Svg', Path: 'Path' }));
jest.mock('@/components/ui/Icon', () => ({ Icon: 'Icon' }));

test.each([
  [{ adapterId: 'claude-code', id: 'x' }, 'claude'],
  [{ adapterId: 'claude-local', id: 'x' }, 'claude'],
  [{ adapterId: 'codex', id: 'x' }, 'codex'],
  [{ adapterId: 'codex-cli', id: 'x' }, 'codex'],
  [{ adapterId: 'opencode', id: 'x' }, 'opencode'],
  [{ adapterId: 'hermes-agent', id: 'x' }, 'hermes'],
  [{ id: 'codex-desk' }, 'codex'],
  [{ adapterId: '', id: 'OpenCode' }, 'opencode'],
  [{ adapterId: 'acp', id: 'my-codex-notes' }, undefined],
  [{ adapterId: 'acp', id: 'x' }, undefined],
  [{ adapterId: 'claude', id: 'x' }, undefined],
  // The Gate's tool field chooses the mark, never a label or an adapter id.
  [{ adapterId: 'acp', id: 'grok-local', tool: 'grok' }, 'grok'],
  [{ adapterId: 'acp', id: 'antigravity-local', tool: 'antigravity' }, 'antigravity'],
  [{ adapterId: 'acp', id: 'grok-local', tool: 'antigravity' }, 'antigravity'],
  [{ adapterId: 'opencode', id: 'x', tool: 'antigravity' }, 'antigravity'],
  [{ id: '' }, undefined],
] as const)('%j is %s', (backend, brand) => {
  expect(backendBrand(backend)).toBe(brand);
});

let view: ReactTestRenderer;
async function draw(adapterId: string) {
  await act(async () => {
    view = create(createElement(BackendLogo, { backend: { adapterId, id: 'x' } }));
  });
}
const all = (type: string) => view.root.findAllByType(type as never);
afterEach(() => act(() => view?.unmount()));

test('Claude keeps its own colour and the others are drawn in the text colour', async () => {
  await draw('claude-code');
  expect(all('Path').map((p) => p.props.fill)).toEqual(['#D97757']);
  act(() => view.unmount());
  for (const [adapter, paths] of [['codex', 1], ['opencode', 1], ['hermes', 3]] as const) {
    await draw(adapter);
    expect(all('Path')).toHaveLength(paths);
    for (const path of all('Path')) {
      expect(path.props.fill).toBe(Palette.textPrimary);
      expect(path.props.fillRule).toBe('evenodd');
      expect(path.props.d.length).toBeGreaterThan(20);
    }
    expect(all('Svg')[0].props).toMatchObject({ viewBox: '0 0 24 24', width: 26, height: 26 });
    if (adapter !== 'hermes') act(() => view.unmount());
  }
});

test('Grok and Antigravity draw their own marks in the text colour', async () => {
  await act(async () => {
    view = create(createElement(BackendLogo, { backend: { adapterId: 'acp', id: 'grok-local', tool: 'grok' } }));
  });
  expect(all('Path')).toHaveLength(1);
  expect(all('Path')[0].props.fill).toBe(Palette.textPrimary);
  expect(all('Path')[0].props.d).toContain('9.27 15.29');
  act(() => view.unmount());
  await act(async () => {
    view = create(createElement(BackendLogo, { backend: { adapterId: 'acp', id: 'antigravity-local', tool: 'antigravity' } }));
  });
  expect(all('Path')).toHaveLength(1);
  expect(all('Path')[0].props.d).toContain('21.751 22.607');
});

test('the tile is 46 dp, and an unknown tool draws the terminal glyph', async () => {
  await draw('acp');
  expect(all('Svg')).toHaveLength(0);
  expect(all('Icon')[0].props.name).toMatchObject({ android: 'terminal' });
  const tile = view.root.findAll((n) => typeof n.type === 'string' && n.props.style?.width === 46);
  expect(tile).toHaveLength(1);
});

test('the source and licence of the marks are recorded', () => {
  const fs = jest.requireActual('fs') as { readFileSync(p: string, e: string): string };
  const note = fs.readFileSync(`${__dirname}/../assets/brand-marks/LICENSE.md`, 'utf8');
  expect(note).toContain('@lobehub/icons-static-svg 1.107.0');
  expect(note).toContain('MIT');
  expect(note).toContain('belong to their owners');
  expect(note).toContain('Grok and Antigravity');
});
declare const __dirname: string;
