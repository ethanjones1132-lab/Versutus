import { approvalDetail } from '@/lib/gateway/approval-detail';
import { executeRun } from '@/lib/gateway/runs';
import type { RunEvent, RunStatus } from '@/lib/gateway/types';

describe('what an approval payload says it is for', () => {
  test('Gate run supervisor: a summary, and the operation is not a command', () => {
    const payload = { approvalId: 'a', operation: 'exec', risk: 'workspace_write', summary: 'This task can modify files.' };
    expect(approvalDetail({ type: 'approval.required', payload })).toEqual({ summary: 'This task can modify files.' });
  });

  test('OpenCode permission: the command, and its description', () => {
    const payload = {
      approvalId: 'p', action: 'bash', permission: 'bash', command: 'git push', resources: ['git *'],
      metadata: { command: 'git push', description: 'Push the branch' },
    };
    expect(approvalDetail({ type: 'approval.required', payload })).toEqual({ command: 'git push', summary: 'Push the branch' });
  });

  test('OpenCode file permission: the file, never as a command', () => {
    const payload = { approvalId: 'p', action: 'edit', permission: 'edit', command: null, resources: ['src/a.ts'], metadata: {} };
    expect(approvalDetail({ type: 'approval.required', payload })).toEqual({ file: 'src/a.ts' });
  });

  test('OpenCode bash permission with only patterns has no command', () => {
    const payload = { approvalId: 'p', permission: 'bash', command: null, resources: ['npm run *'], metadata: {} };
    expect(approvalDetail({ type: 'approval.required', payload })).toBeUndefined();
  });

  test.each(['Claude Code', 'Codex', 'ACP'])('%s announcement: the Gate summary; a ruling is not a request', () => {
    const payload = { approvalId: 'v', summary: 'Run a shell command (Bash)?', state: 'pending', gateDecision: true };
    expect(approvalDetail({ type: 'approval.required', payload })).toEqual({ summary: 'Run a shell command (Bash)?' });
    expect(approvalDetail({ type: 'approval.required', payload: { ...payload, state: 'approved' } })).toBeUndefined();
  });

  test('Hermes approval.request, as the event and as the status field', () => {
    const event = { event: 'approval.request', run_id: 'r', command: 'rm -rf build', description: 'recursive delete' };
    expect(approvalDetail(event)).toEqual({ command: 'rm -rf build', summary: 'recursive delete' });
  });

  test('a command given as argv is joined; data is read as well as payload', () => {
    expect(approvalDetail({ type: 'approval.required', data: { command: ['ls', '-la'] } })).toEqual({ command: 'ls -la' });
  });

  test.each([undefined, null, 'approval', {}, { type: 'approval.required' }, { payload: { approvalId: 'a', summary: '  ' } }])(
    'no detail: %p',
    (raw) => expect(approvalDetail(raw)).toBeUndefined(),
  );
});

function client(statuses: Partial<RunStatus>[], events: RunEvent[] = []) {
  let read = 0;
  return {
    startRun: async () => ({ run_id: 'r1', status: 'started' }),
    getRunStatus: async () => ({ run_id: 'r1', ...statuses[Math.min(read++, statuses.length - 1)] }) as RunStatus,
    streamRunEvents: async (_id: string, onEvent: (event: RunEvent) => void) => events.forEach(onEvent),
    resolveApproval: async () => undefined,
    stopRun: async () => undefined,
  };
}

describe('executeRun hands the request to whoever asks', () => {
  test('from the status read (Hermes)', async () => {
    const ask = jest.fn(async () => ({ approved: true }));
    await executeRun(
      client([
        { status: 'waiting_for_approval', approval: { event: 'approval.request', command: 'rm x', description: 'delete' } },
        { status: 'completed' },
      ]),
      'tidy up',
      { onApprovalRequired: ask, sleep: async () => undefined },
    );
    expect(ask).toHaveBeenCalledWith('r1', 'tidy up', undefined, { command: 'rm x', summary: 'delete' });
  });

  test('from the event stream, with the class the policy reads unchanged', async () => {
    const ask = jest.fn(async () => ({ approved: true }));
    await executeRun(
      client(
        [{ status: 'running' }, { status: 'waiting-approval' }, { status: 'completed' }],
        [{ type: 'approval.required', data: { risk: 'host_write', summary: 'Writes outside' } }],
      ),
      'tidy up',
      { onApprovalRequired: ask, sleep: async () => undefined },
    );
    expect(ask).toHaveBeenCalledWith('r1', 'tidy up', 'host_write', { summary: 'Writes outside' });
  });
});
