/**
 * The consolidated thread-config sheet (polish roadmap 2.2): sessions, models,
 * and chat backends used to be three separate sheets stacked off three header
 * triggers; they now share one host, one section to a sheet. This module is
 * the pure contract between that sheet and the visibility flags it multiplexes
 * — two provider-owned (modelPicker, sessionSelector) and one screen-local
 * (backend picker) — so the derivation stays node-testable.
 */

/** Which section of the consolidated thread-config sheet is active. */
export type ThreadConfigMode = 'sessions' | 'models' | 'backends';

export type ModelPickerMode = 'default' | 'fallbacks' | 'agent';

export type ThreadConfigVisibility = {
  sessionsVisible: boolean;
  modelsVisible: boolean;
  backendsVisible: boolean;
};

/**
 * Single source of truth for which thread-config section is open. The
 * consolidated sheet owns no visibility state of its own; it derives the mode
 * from the same flags the old separate sheets answered to, so provider-driven
 * opens (bot flows calling openModelPicker directly) keep working untouched.
 * Precedence mirrors the old stacked mount order in chat-screen (model picker
 * last-mounted won) so a same-tick race resolves exactly like before.
 */
export function resolveThreadConfigMode(
  visibility: ThreadConfigVisibility,
): ThreadConfigMode | null {
  if (visibility.modelsVisible) return 'models';
  if (visibility.sessionsVisible) return 'sessions';
  if (visibility.backendsVisible) return 'backends';
  return null;
}

/** Only a configurable chat with a loaded backend list can move between backends. */
export function threadConfigBackendsAllowed(
  surfaceKind: string,
  backendsCount: number,
): boolean {
  return surfaceKind === 'configurable' && backendsCount > 0;
}

/**
 * Overflow New session is the named Sessions door, not a second untitled
 * create. The header chip already opens this section.
 */
export function overflowNewSessionHop(): ThreadConfigMode {
  return 'sessions';
}

/** Each section's sheet title; the models one keeps the picker's other modes. */
export function threadConfigTitle(
  mode: ThreadConfigMode,
  modelMode?: ModelPickerMode,
  agentId?: string,
  botName?: string,
): string {
  switch (mode) {
    case 'sessions':
      return botName ? `Chats with ${botName}` : 'Your chats';
    case 'backends':
      return 'Runs on';
    case 'models':
      if (modelMode === 'agent' && agentId) return `Model for agent ${agentId}`;
      if (modelMode === 'fallbacks') return 'Fallback models';
      return 'Model';
  }
}
