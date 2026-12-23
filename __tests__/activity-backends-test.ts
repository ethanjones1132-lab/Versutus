import { backendMark, backendMarks, backendName, backendNames, gapLine } from '@/lib/activity/backends';
import { clockTime } from '@/lib/activity/day-spans';

const backend = (id: string, label: string, status: 'complete' | 'partial' | 'failed' | 'unavailable' = 'complete') => ({
  id,
  label,
  status,
});

test('a known adapter is named properly, anything else as the Gate says', () => {
  expect(backendName('Opencode-local', 'opencode-local')).toBe('OpenCode');
  expect(backendName('My box', 'claude-code-local')).toBe('Claude Code');
  expect(backendName('Codex', 'x1')).toBe('Codex');
  expect(backendName('hermes', 'h')).toBe('Hermes');
  expect(backendName(undefined, 'openclaw')).toBe('OpenClaw');
  expect(backendName('Studio agent', 'x1')).toBe('Studio agent');
  expect(backendName(undefined, 'x1')).toBe('x1');
});

test('two that would share a name keep the Gate’s labels', () => {
  const names = backendNames([backend('codex', 'Codex work'), backend('codex-local', 'Codex home'), backend('hermes', 'h')]);
  expect([...names.values()]).toEqual(['Codex work', 'Codex home', 'Hermes']);
});

test('a monogram comes from the words of the name', () => {
  expect(['Claude Code', 'OpenCode', 'Hermes', 'codex'].map(backendMark)).toEqual(['CC', 'OC', 'H', 'C']);
});

test('one that collides takes the first two letters', () => {
  const marks = backendMarks([backend('opencode', 'x'), backend('openclaw', 'y'), backend('codex', 'z'), backend('cursor', 'Cursor')]);
  expect([...marks.values()]).toEqual(['OC', 'Op', 'C', 'Cu']);
});

test('gaps are one sentence, without the word backend', () => {
  const line = (...list: ReturnType<typeof backend>[]) => gapLine(list);
  expect(line(backend('codex', 'Codex'))).toBeUndefined();
  expect(line(backend('codex', 'codex', 'partial'))).toBe('Some Codex work could not be read.');
  expect(line(backend('codex', 'c', 'partial'), backend('hermes', 'h', 'failed'))).toBe(
    'Some Codex and Hermes work could not be read.',
  );
  expect(line(backend('codex', 'c', 'failed'))).toBe('Codex work could not be read.');
  expect(
    line(backend('codex', 'c', 'failed'), backend('hermes', 'h', 'unavailable'), backend('opencode-local', 'o', 'failed')),
  ).toBe('Codex, Hermes and OpenCode work could not be read.');
});

test('a time never splits from its AM or PM', () => {
  expect(clockTime(new Date(2026, 11, 23, 11, 13).getTime())).toBe('11:13\u00a0AM');
});

it('says which routines could not be read, and counts no backend that has none', () => {
  const line = (...list: ReturnType<typeof backend>[]) => gapLine(list, 'routines');
  expect(line(backend('hermes-local', 'Hermes', 'partial'))).toBe('Some Hermes routines could not be read.');
  expect(line(backend('hermes-local', 'Hermes', 'failed'))).toBe('Hermes routines could not be read.');
  expect(line(backend('codex', 'Codex', 'unavailable'))).toBeUndefined();
});
