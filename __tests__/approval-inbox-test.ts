import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import {
  approvalClassLabel,
  approvalInboxCopy,
  approvalRowsFromUnknown,
  batchApprovableRows,
  listApprovalDecisions,
  type ApprovalRow,
} from '@/lib/gateway/approvals';
import type { AgentQuestion } from '@/lib/gateway/questions';
import { ApprovalInbox } from '@/components/activity/approval-inbox';

jest.mock('@/lib/storage/key-value', () => ({
  keyValueStorage: {
    getItem: jest.fn(),
    setItem: jest.fn(),
    removeItem: jest.fn(),
  },
}));

jest.mock('react-native-reanimated', () => ({
  Easing: {
    bezier: () => (value: number) => value,
    elastic: () => (value: number) => value,
  },
}));

jest.mock('@/components/ui', () => ({
  Button: 'Button',
  ErrorCard: 'ErrorCard',
  Icon: 'Icon',
  Skeleton: 'Skeleton',
  Text: 'Text',
}));

jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/components/chat/question-card', () => ({ QuestionCard: 'QuestionCard' }));
jest.mock('@/components/ui/ListRow', () => ({ ListRow: 'ListRow' }));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Defs: 'Defs',
  RadialGradient: 'RadialGradient',
  Rect: 'Rect',
  Stop: 'Stop',
}));
jest.mock('@/hooks/use-crest-fleet', () => ({
  useBotCrest: () => ({ tone: { from: '#000', to: '#fff' } }),
}));

const mockInboxState = {
  pendingApprovals: [] as ApprovalRow[],
  pendingApprovalsState: 'ready' as 'loading' | 'ready' | 'failed' | 'unavailable',
  pendingApprovalsError: null as string | null,
  approvalBusy: null as string | null,
  pendingQuestions: [] as AgentQuestion[],
};

const mockAnswered: { questionId: string; answer: unknown }[] = [];
const mockDeclined: string[] = [];

jest.mock('@/context/gateway-provider', () => ({
  useGateway: () => ({
    pendingApprovals: mockInboxState.pendingApprovals,
    pendingApprovalsState: mockInboxState.pendingApprovalsState,
    pendingApprovalsError: mockInboxState.pendingApprovalsError,
    approvalBusy: mockInboxState.approvalBusy,
    refreshPendingApprovals: jest.fn(async () => undefined),
    decideApproval: jest.fn(async () => undefined),
    pendingQuestions: mockInboxState.pendingQuestions,
    answerQuestion: jest.fn(async (questionId: string, answer: unknown) => {
      mockAnswered.push({ questionId, answer });
    }),
    declineQuestion: jest.fn(async (questionId: string) => {
      mockDeclined.push(questionId);
    }),
  }),
}));

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(rel: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...rel].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

describe('approvalRowsFromUnknown', () => {
  it('reads the Gate approvals.pending shape with its class and summary', () => {
    const rows = approvalRowsFromUnknown({
      approvals: [
        {
          approvalId: 'a1',
          type: 'workspace_write',
          runId: 'run-1',
          environmentId: 'codex',
          operation: 'prompt',
          summary: 'This task can modify files.',
        },
      ],
    });
    expect(rows).toEqual([
      {
        approvalId: 'a1',
        cls: 'workspace_write',
        runId: 'run-1',
        environmentId: 'codex',
        operation: 'prompt',
        summary: 'This task can modify files.',
        createdAt: undefined,
      },
    ]);
  });

  it('accepts a pending list and drops rows without an id', () => {
    const rows = approvalRowsFromUnknown({
      pending: [{ id: 'b2', risk: 'credential' }, { type: 'read' }, null],
    });
    expect(rows.map((row) => row.approvalId)).toEqual(['b2']);
    expect(rows[0].cls).toBe('credential');
  });

  it('fails closed to unknown for an unfamiliar class', () => {
    const rows = approvalRowsFromUnknown({ approvals: [{ approvalId: 'c3', type: 'shell' }] });
    expect(rows[0].cls).toBe('unknown');
  });

  it('reads junk as no approvals', () => {
    expect(approvalRowsFromUnknown(null)).toEqual([]);
    expect(approvalRowsFromUnknown({ approvals: 'nope' })).toEqual([]);
  });
});

it('reads recent Gate decisions through the approval history RPC', async () => {
  const decisions = [{ approvalId: 'a1', decision: 'denied', source: 'voice' }];
  const rpcRequest = jest.fn().mockResolvedValue({ decisions });
  await expect(listApprovalDecisions({ rpcRequest }, 8)).resolves.toEqual(decisions);
  expect(rpcRequest).toHaveBeenCalledWith('approvals.decisions', { limit: 8 });
});

describe('batch approval is read-only only', () => {
  const row = (approvalId: string, cls: Parameters<typeof approvalClassLabel>[0]) => ({ approvalId, cls });
  it('keeps read-only rows and drops every other class', () => {
    const rows = [row('a', 'read'), row('b', 'destructive'), row('c', 'unknown'), row('d', 'read')];
    expect(batchApprovableRows(rows).map((entry) => entry.approvalId)).toEqual(['a', 'd']);
  });

  it('an all-destructive batch has nothing to approve', () => {
    expect(batchApprovableRows([row('a', 'credential'), row('b', 'bypass')])).toEqual([]);
  });
});

describe('copy', () => {
  it('prefers the summary and falls back to the class sentence', () => {
    expect(approvalInboxCopy({ approvalId: 'a', cls: 'read', summary: 'Overwrite the file?' })).toBe(
      'Overwrite the file?',
    );
    expect(approvalInboxCopy({ approvalId: 'a', cls: 'workspace_write' })).toBe(
      'A workspace write command needs your approval.',
    );
  });

  it('labels a class as words', () => {
    expect(approvalClassLabel('host_write')).toBe('host write');
  });
});

describe('Activity mounts the inbox', () => {
  it('renders ApprovalInbox and refreshes it on pull', () => {
    const activity = readSource(['src', 'app', '(tabs)', 'activity.tsx']);
    const today = readSource(['src', 'components', 'activity', 'today-section.tsx']);
    expect(today).toContain("import { ApprovalInbox } from '@/components/activity/approval-inbox'");
    expect(today).toContain('<ApprovalInbox');
    expect(activity).toContain('refreshPendingApprovals');
  });

  it('the inbox offers a fail-closed batch control', () => {
    const inbox = readSource(['src', 'components', 'activity', 'approval-inbox.tsx']);
    expect(inbox).toContain('batchApprovableRows');
    expect(inbox).toContain('Deny all');
  });
});

function readInbox(): string {
  return readSource(['src', 'components', 'activity', 'approval-inbox.tsx']);
}

function readProvider(): string {
  return readSource(['src', 'context', 'gateway-provider.tsx']);
}

// The pending list started [] and refreshPendingApprovals folded every
// refusal back into [], so in-flight and failed both claimed "No approvals
// are waiting." The provider must settle three phases and the card must
// branch on them — the empty caption only from a completed, successful read.
describe('Approvals card tells loading, failed, and empty apart', () => {
  test('the provider tracks the pending read as loading, ready, or failed', () => {
    const src = readProvider();
    expect(src).toMatch(/useState<'loading' \| 'ready' \| 'failed'>\('loading'\)/);
    expect(src).toMatch(/setPendingApprovalsState\('failed'\)/);
    expect(src).toMatch(/setPendingApprovalsState\('ready'\)/);
    // A refusal keeps its message instead of vanishing into a silent [].
    expect(src).toContain('setPendingApprovalsError(');
  });

  test('while the read is in flight the card shows a Skeleton, never the empty caption', () => {
    const src = readInbox();
    const loadingAt = src.indexOf("pendingApprovalsState === 'loading'");
    const skeletonAt = src.indexOf('<Skeleton');
    const readyAt = src.indexOf("pendingApprovalsState === 'ready'");
    const emptyAt = src.indexOf('No approvals are waiting.');
    expect(loadingAt).toBeGreaterThanOrEqual(0);
    expect(skeletonAt).toBeGreaterThan(loadingAt);
    expect(readyAt).toBeGreaterThan(loadingAt);
    // The empty caption is only reachable from the ready branch.
    expect(emptyAt).toBeGreaterThan(readyAt);
  });

  test('a failed read renders an ErrorCard with a retry, not the empty caption', () => {
    const src = readInbox();
    const failedAt = src.indexOf("pendingApprovalsState === 'failed'");
    expect(failedAt).toBeGreaterThanOrEqual(0);
    const errorCardAt = src.indexOf('<ErrorCard', failedAt);
    expect(errorCardAt).toBeGreaterThan(failedAt);
    expect(src.slice(failedAt)).toMatch(/onRetry=\{[\s\S]*refreshPendingApprovals/);
    const readyAt = src.indexOf("pendingApprovalsState === 'ready'");
    expect(readyAt).toBeGreaterThan(failedAt);
    const emptyAt = src.indexOf('No approvals are waiting.');
    expect(emptyAt).toBeGreaterThan(readyAt);
  });

  test('the ready branch keeps the empty caption, the batch controls, and the rows', () => {
    const src = readInbox();
    // Fail-closed batch filter still feeds the branch (derived at the top).
    expect(src).toContain('batchApprovableRows(pendingApprovals)');
    const readyAt = src.indexOf("pendingApprovalsState === 'ready'");
    expect(readyAt).toBeGreaterThanOrEqual(0);
    const readyBody = src.slice(readyAt);
    expect(readyBody).toContain('No approvals are waiting.');
    expect(readyBody).toContain('approvable.length > 0');
    expect(readyBody).toContain('Deny all');
    expect(readyBody).toContain('approvalBusy === row.approvalId');
  });
});

// decideApproval rejects with no catch at the provider (try/finally only)
// and every call site was `void`, so a Gate refusal cleared busy and left
// the row pending with zero feedback. The inbox catches and names it.
describe('a refused Approve/Deny names the failure', () => {
  test('single and batch decisions catch the refusal and record a message', () => {
    const src = readInbox();
    expect(src).toContain('setDecideError(');
    // Both paths: the one-row wrapper and the batch loop.
    const decideAt = src.indexOf('const decide =');
    const decideAllAt = src.indexOf('const decideAll =');
    expect(decideAt).toBeGreaterThanOrEqual(0);
    expect(decideAllAt).toBeGreaterThan(decideAt);
    expect(src.slice(decideAt, decideAllAt)).toMatch(/catch \(caught\)/);
    expect(src.slice(decideAllAt)).toMatch(/catch \(caught\)/);
    // The row buttons route through the wrapper, not the raw provider call.
    expect(src).toContain("onPress={() => void decide(row.approvalId, 'approve')}");
    expect(src).toContain("onPress={() => void decide(row.approvalId, 'deny')}");
    expect(src).toContain('void decideAll(');
  });

  test('the refusal renders as an ErrorCard above the list, dismissible', () => {
    const src = readInbox();
    const decideErrAt = src.indexOf('{decideError ?');
    expect(decideErrAt).toBeGreaterThanOrEqual(0);
    const errorCardAt = src.indexOf('<ErrorCard', decideErrAt);
    expect(errorCardAt).toBeGreaterThan(decideErrAt);
    expect(src.slice(decideErrAt, decideErrAt + 600)).toMatch(/onDismiss=\{[\s\S]*setDecideError\(null\)/);
    // It sits above the list branches so a failed tap is never scrolled past.
    const loadingAt = src.indexOf("pendingApprovalsState === 'loading'");
    expect(loadingAt).toBeGreaterThan(decideErrAt);
  });

  test('a successful decision clears the notice', () => {
    const src = readInbox();
    const decideAt = src.indexOf('const decide =');
    const decideAllAt = src.indexOf('const decideAll =');
    expect(src.slice(decideAt, decideAllAt)).toMatch(/setDecideError\(null\)/);
    expect(src.slice(decideAllAt)).toMatch(/setDecideError\(null\)/);
  });
});

describe('the Bot detail sheet carries the opt-in', () => {
  it('mounts the policy row', () => {
    const sheet = readSource(['src', 'components', 'chat', 'bot-detail-sheet.tsx']);
    expect(sheet).toContain("import { BotApprovalPolicyRow } from '@/components/chat/bot-approval-policy'");
    expect(sheet).toContain('<BotApprovalPolicyRow');
  });

  it('the toggle only stores a read-only opt-in', () => {
    const row = readSource(['src', 'components', 'chat', 'bot-approval-policy.tsx']);
    expect(row).toContain('setApprovalPolicy');
    expect(row).toContain('approvalPolicyCopy');
  });
});

describe('Settings shows the decision history', () => {
  it('reads the audit and renders the rows', () => {
    const settings = readSource(['src', 'app', 'gateway', 'settings.tsx']);
    expect(settings).toContain('loadApprovalAudit');
    expect(settings).toContain('approvalAuditCopy');
    expect(settings).toContain('Decision history');
  });
});

function inboxQuestion(): AgentQuestion {
  return {
    questionId: 'q-1',
    sessionId: 'ses-1',
    title: 'Questions',
    prompts: [
      {
        key: 'q0',
        header: 'Colour',
        text: 'Which colour do you want?',
        mode: 'single',
        allowCustom: false,
        options: [{ label: 'Blue', description: 'Blue' }],
      },
    ],
  };
}

describe('ApprovalInbox shows pending questions', () => {
  let renderer: ReactTestRenderer | null = null;

  async function renderInbox(): Promise<ReactTestRenderer> {
    await act(async () => {
      renderer = create(createElement(ApprovalInbox));
    });
    return renderer!;
  }

  afterEach(async () => {
    if (renderer) {
      const doomed = renderer;
      renderer = null;
      await act(async () => {
        doomed.unmount();
      });
    }
    mockInboxState.pendingApprovals = [];
    mockInboxState.pendingQuestions = [];
    mockInboxState.pendingApprovalsState = 'ready';
  });

  it('renders a pending question above approvals and wires the answer', async () => {
    mockInboxState.pendingApprovals = [
      { approvalId: 'a-1', cls: 'workspace_write', summary: 'Overwrite the file?' },
    ];
    mockInboxState.pendingQuestions = [inboxQuestion()];
    const tree = await renderInbox();

    const questionIndex = tree.root.findAll(
      (node) => node.type === ('QuestionCard' as ElementType),
    )[0];
    const approvalTextIndex = tree.root.findAll(
      (node) =>
        typeof node.type === 'string'
        && (node.props as { children?: unknown }).children === 'Overwrite the file?',
    )[0];
    expect(questionIndex).toBeDefined();
    expect(approvalTextIndex).toBeDefined();
    const allNodes = tree.root.findAll(() => true);
    expect(allNodes.indexOf(questionIndex)).toBeLessThan(allNodes.indexOf(approvalTextIndex));

    const card = questionIndex as unknown as { props: { question: AgentQuestion; onAnswer: (answer: unknown) => Promise<void>; onDecline: () => Promise<void> } };
    expect(card.props.question.questionId).toBe('q-1');
    await act(async () => {
      await card.props.onAnswer({ q0: 'Blue' });
    });
    expect(mockAnswered).toEqual([{ questionId: 'q-1', answer: { q0: 'Blue' } }]);
  });

  it('suppresses the empty approval state while a question is waiting', async () => {
    mockInboxState.pendingApprovals = [];
    mockInboxState.pendingQuestions = [inboxQuestion()];
    const tree = await renderInbox();

    expect(tree.root.findAll((node) => node.type === ('QuestionCard' as ElementType))).toHaveLength(1);
    const emptyCaption = tree.root.findAll(
      (node) =>
        typeof node.type === 'string'
        && (node.props as { children?: unknown }).children === 'No approvals are waiting.',
    );
    expect(emptyCaption).toHaveLength(0);
  });
});
