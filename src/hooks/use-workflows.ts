import { useGateway } from '@/context/gateway-provider';
import { createWorkflowOwner } from '@/lib/tools/workflow-owner';

const empty = createWorkflowOwner({
  fetch: async () => {
    throw new Error('Offline');
  },
  listBots: async () => [],
});
const unavailable = { ...empty, ...empty.snapshot() };

export function useWorkflows() {
  return useGateway().workflowTools ?? unavailable;
}
