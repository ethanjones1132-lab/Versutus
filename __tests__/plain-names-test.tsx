import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { environmentStateWord } from '@/lib/gateway/entity-actions';
import { providerDisplayName } from '@/lib/gateway/model-selection';

test.each(['needs-auth', 'needs_auth'])('%s is a sign-in on the PC', (state) => {
  expect(environmentStateWord(state)).toBe('Sign in on your PC');
});

test.each(['ready', 'busy', 'stopped', 'disabled', 'not_installed', 'incompatible', 'degraded', 'starting', 'unavailable'])(
  '%s has its own words, with - read like _',
  (state) => {
    const word = environmentStateWord(state);
    expect(word).toMatch(/^[A-Z]/);
    expect(word).not.toMatch(/[_-]/);
    expect(environmentStateWord(state.replaceAll('_', '-'))).toBe(word);
  },
);

test.each([
  ['opencode-go', 'OpenCode Go'],
  ['Opencode-go', 'OpenCode Go'],
  ['opencode_go', 'OpenCode Go'],
  ['opencode', 'OpenCode'],
  ['openai-codex', 'OpenAI Codex'],
])('%s is written %s', (id, name) => {
  expect(providerDisplayName(id)).toBe(name);
});

test('command history is a plain line like its neighbours', () => {
  const source = readFileSync(join(__dirname, '../src/components/chat/command-history-section.tsx'), 'utf8');
  expect(source).toContain('<SheetLine');
  expect(source).not.toContain('iconTile');
  expect(source).not.toContain('Slash commands run in this chat, newest first.</Text>');
});
