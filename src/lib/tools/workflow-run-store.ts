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
    if ((await workflowStorage.getItem(workflowsStorageKey(scope))) !== null) return current.workflows;
    const legacy = await readWorkflowsForWrite(gatewayId);
    if (!legacy.ok) throw new Error(legacy.error);
    if (legacy.workflows.length) {
      await saveWorkflows(scope, legacy.workflows);
      await workflowStorage.removeItem(workflowsStorageKey(gatewayId));
    }
    return legacy.workflows;
  });
  migration = result.then(
    () => {},
    () => {},
  );
  return result;
}
