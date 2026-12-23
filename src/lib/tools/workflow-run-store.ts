import {
  workflowStorage,
  readWorkflowsForWrite,
  saveWorkflows,
  workflowsStorageKey,
  type Workflow,
} from '@/lib/gateway/workflows';
import type { WorkflowRun } from './workflow-runner';

const key = (scope: string) => 'versutus:workflow-runs:' + scope;
const states = ['running', 'waiting', 'paused', 'done', 'failed', 'stopped', 'unknown'];

export async function loadRuns(scope: string): Promise<WorkflowRun[]> {
  const raw = await workflowStorage.getItem(key(scope));
  if (raw === null) return [];
  const parsed: WorkflowRun[] = JSON.parse(raw);
  if (
    !Array.isArray(parsed) ||
    !parsed.every(
      (r) =>
        typeof r?.runId === 'string' &&
        typeof r.workflowId === 'string' &&
        typeof r.name === 'string' &&
        Number.isInteger(r.at) &&
        r.at >= 0 &&
        states.includes(r.status) &&
        (r.error == null || typeof r.error === 'string') &&
        Array.isArray(r.steps) &&
        r.steps.length > r.at &&
        r.steps.every(
          (s) => typeof s?.id === 'string' && typeof s.botId === 'string' && typeof s.prompt === 'string',
        ) &&
        Array.isArray(r.turns) &&
        r.turns.length === r.at + 1 &&
        r.turns.every((t) => typeof t?.turnId === 'string' && (t.text == null || typeof t.text === 'string')),
    )
  ) {
    throw new Error('Could not read workflow runs.');
  }
  return parsed;
}

export function saveRuns(scope: string, runs: WorkflowRun[]) {
  return workflowStorage.setItem(key(scope), JSON.stringify(runs));
}

// The first credential to open the old profile claims its unscoped definitions.
// Never copy history across credentials or replace a store that failed to read.
let migration = Promise.resolve();
export async function openDefinitions(scope: string, gatewayId: string): Promise<Workflow[]> {
  const result = migration.then(async () => {
    const current = await readWorkflowsForWrite(scope);
    if (!current.ok) throw new Error(current.error);
    const claim = 'versutus:workflow-migration:' + gatewayId;
    const owner = await workflowStorage.getItem(claim);
    if (owner !== null && owner !== scope) return current.workflows;
    const copied = (await workflowStorage.getItem(workflowsStorageKey(scope))) !== null;
    if (copied && owner === null) return current.workflows;
    const legacy = await readWorkflowsForWrite(gatewayId);
    if (!legacy.ok) throw new Error(legacy.error);
    if (!copied && legacy.workflows.length) {
      // Reserve the legacy copy before writing its destination. A crash between
      // the copy and deletion must never let another credential import it.
      if (owner === null) await workflowStorage.setItem(claim, scope);
      await saveWorkflows(scope, legacy.workflows);
    }
    if (owner === scope || legacy.workflows.length) {
      await workflowStorage.removeItem(workflowsStorageKey(gatewayId));
      await workflowStorage.removeItem(claim);
    }
    return copied ? current.workflows : legacy.workflows;
  });
  migration = result.then(
    () => {},
    () => {},
  );
  return result;
}
