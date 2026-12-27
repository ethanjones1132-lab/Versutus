/** Which of the tools we have a mark for a chat backend is. */
export type BackendBrand = 'claude' | 'codex' | 'opencode' | 'hermes' | 'grok' | 'antigravity';

/** By the Gate's tool field first, then its adapter or id. Never by its label. */
export function backendBrand(backend: { adapterId?: string; id: string; tool?: string }): BackendBrand | undefined {
  if (backend.tool === 'grok' || backend.tool === 'antigravity') return backend.tool;
  const name = (backend.adapterId || backend.id).toLowerCase();
  if (name === 'claude-code' || name === 'claude-local') return 'claude';
  if (name.startsWith('codex')) return 'codex';
  if (name.startsWith('opencode')) return 'opencode';
  if (name.startsWith('hermes')) return 'hermes';
  return undefined;
}
