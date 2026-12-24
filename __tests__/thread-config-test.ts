import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  overflowNewSessionHop,
  resolveThreadConfigMode,
  threadConfigBackendsAllowed,
  threadConfigTitle,
} from '@/lib/gateway/thread-config';

// Polish roadmap 2.2: sessions/models/backends consolidated into ONE sheet.
// The host owns no visibility state — it derives its mode from the same flags
// the old separate sheets answered to. These pins hold the derivation and the
// title contract so the consolidation cannot silently change which section a
// race resolves to or what the sheet is called per mode.

test('closed when every visibility flag is off', () => {
  expect(
    resolveThreadConfigMode({ sessionsVisible: false, modelsVisible: false, backendsVisible: false }),
  ).toBeNull();
});

test('each flag alone selects its own section', () => {
  expect(
    resolveThreadConfigMode({ sessionsVisible: true, modelsVisible: false, backendsVisible: false }),
  ).toBe('sessions');
  expect(
    resolveThreadConfigMode({ sessionsVisible: false, modelsVisible: true, backendsVisible: false }),
  ).toBe('models');
  expect(
    resolveThreadConfigMode({ sessionsVisible: false, modelsVisible: false, backendsVisible: true }),
  ).toBe('backends');
});

test('precedence mirrors the old stacked mount order: models, then sessions, then backends', () => {
  // The model picker mounted last in chat-screen, so a same-tick collision
  // resolved to it; the derived mode must do exactly the same.
  expect(
    resolveThreadConfigMode({ sessionsVisible: true, modelsVisible: true, backendsVisible: false }),
  ).toBe('models');
  expect(
    resolveThreadConfigMode({ sessionsVisible: true, modelsVisible: false, backendsVisible: true }),
  ).toBe('sessions');
  expect(
    resolveThreadConfigMode({ sessionsVisible: false, modelsVisible: true, backendsVisible: true }),
  ).toBe('models');
  expect(
    resolveThreadConfigMode({ sessionsVisible: true, modelsVisible: true, backendsVisible: true }),
  ).toBe('models');
});

test('titles match the sheets this consolidates', () => {
  expect(threadConfigTitle('sessions')).toBe('Your chats');
  expect(threadConfigTitle('sessions', undefined, undefined, 'Forge')).toBe('Chats with Forge');
  expect(threadConfigTitle('backends')).toBe('Runs on');
});

test('overflow New session hops to the named Sessions section', () => {
  expect(overflowNewSessionHop()).toBe('sessions');
  expect(threadConfigTitle(overflowNewSessionHop())).toBe('Your chats');
  expect(overflowNewSessionHop()).not.toBe('models');
  expect(overflowNewSessionHop()).not.toBe('backends');
});

test('models title keeps the picker mode wording, including agent targeting', () => {
  expect(threadConfigTitle('models')).toBe('Model');
  expect(threadConfigTitle('models', 'default')).toBe('Model');
  expect(threadConfigTitle('models', 'fallbacks')).toBe('Fallback models');
  expect(threadConfigTitle('models', 'agent', 'researcher')).toBe('Model for agent researcher');
  // An agent-mode open without an id falls back to the plain title rather
  // than rendering "for agent undefined".
  expect(threadConfigTitle('models', 'agent')).toBe('Model');
});

// Which chats can move between backends: This chat offers "Runs on" from this.
describe('threadConfigBackendsAllowed', () => {
  test('configurable thread with loaded backends offers the section', () => {
    expect(threadConfigBackendsAllowed('configurable', 2)).toBe(true);
    expect(threadConfigBackendsAllowed('configurable', 1)).toBe(true);
  });

  test('no backends, no section — even on the configurable thread', () => {
    expect(threadConfigBackendsAllowed('configurable', 0)).toBe(false);
  });

  test('any other surface refuses the section regardless of backends', () => {
    for (const kind of ['bot', 'opening', 'group']) {
      expect(threadConfigBackendsAllowed(kind, 3)).toBe(false);
    }
  });
});

// This repo has jest-expo but no component renderer (see
// markdown-font-cap-test.ts), so the Models-section lock caption is pinned
// against the source the sheet renders. The list itself is scoped by
// chat-screen's `modelRows`; the caption is what names the backend it is
// scoped to, so the scope is visible rather than silent.
describe('Models section lock caption', () => {
  const source = readFileSync(
    join(__dirname, '..', 'src', 'components', 'chat', 'thread-config-sheet.tsx'),
    'utf8',
  );

  test('renders the caption naming the backend label', () => {
    expect(source).toContain('Models served by {backendLabel}');
    expect(source).not.toContain('Backends tab');
  });
});
