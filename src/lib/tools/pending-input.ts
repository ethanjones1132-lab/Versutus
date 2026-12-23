import type { ApprovalRow } from '@/lib/gateway/approvals';
import type { AgentQuestion } from '@/lib/gateway/questions';

export function needsInput(
  {
    pendingQuestions = [],
    pendingApprovals = [],
  }: { pendingQuestions?: AgentQuestion[]; pendingApprovals?: ApprovalRow[] },
  { turnId, sessionId }: { turnId: string; sessionId?: string },
) {
  return (
    pendingQuestions.some((q) => sessionId && q.sessionId === sessionId) ||
    pendingApprovals.some((a) => a.runId === turnId || (sessionId && a.runId === sessionId))
  );
}
