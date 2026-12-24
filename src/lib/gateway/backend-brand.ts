/** Which of the tools we have a mark for a chat backend is. */
export type BackendBrand = 'claude' | 'codex' | 'opencode' | 'hermes';

/** By its adapter, or by its id when it names no adapter. Anything else has no mark. */
export function backendBrand(backend: { adapterId?: string; id: string }): BackendBrand | undefined {
  const name = (backend.adapterId || backend.id).toLowerCase();
  if (name === 'claude-code' || name === 'claude-local') return 'claude';
  if (name.startsWith('codex')) return 'codex';
  if (name.startsWith('opencode')) return 'opencode';
  if (name.startsWith('hermes')) return 'hermes';
  return undefined;
}
