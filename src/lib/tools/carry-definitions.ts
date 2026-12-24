import { readWorkflowsForWrite, saveWorkflows, workflowStorage, workflowsStorageKey } from '@/lib/gateway/workflows';
import type { GatewayProfile } from '@/lib/gateway/types';
import { carryToolButtons } from './button-store';
import { deviceScope } from './device-scope';

type Profile = Pick<GatewayProfile, 'id' | 'token'>;

/**
 * Pairing the same phone again gives the same saved gateway a new key, and so a
 * new scope. What the person made comes along; what happened does not. It never
 * stands in the way of pairing: anything unreadable is left where it is.
 */
export async function carryDefinitions(before: Profile | undefined, after: Profile) {
  if (!before || before.id !== after.id || before.token === after.token) return;
  const from = deviceScope(before)!;
  const to = deviceScope(after)!;
  await carryToolButtons(from, to).catch(() => undefined);
  try {
    if ((await workflowStorage.getItem(workflowsStorageKey(to))) !== null) return;
    const old = await readWorkflowsForWrite(from);
    if (old.ok && old.workflows.length) await saveWorkflows(to, old.workflows);
  } catch {
    // The old key's copy stays.
  }
}
