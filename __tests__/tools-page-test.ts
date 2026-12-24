import { previewRows, connectionLine } from '@/components/tools/terminal-card';
jest.mock('@/constants/tokens', () => ({FontFamily:{}}));
jest.mock('@/hooks/use-tokens', () => ({}));
jest.mock('@/context/shell-provider', () => ({}));
jest.mock('@/components/ui/Icon', () => ({}));
jest.mock('@/components/tools/top-light', () => ({}));
jest.mock('@/lib/stage/composer-light', () => ({}));
test('the preview keeps the last six non-empty lines and their colours', () => {
  const rows = ['a','b','','c','d','e','f','g','  '].map(t => [{t,fg:2}]);
  expect(previewRows(rows)).toEqual([rows[1], ...rows.slice(3,8)]);
});
test('a disconnected Gate is named honestly', () => {
  expect(connectionLine('PC', false)).toBe('Can’t reach PC');
  expect(connectionLine('PC', true)).toBe('Connected to PC');
});
