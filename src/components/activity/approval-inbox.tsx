import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Face, LitShell, useLaneTone } from '@/components/activity/lit-shell';
import { QuestionCard } from '@/components/chat/question-card';
import { Button, ErrorCard, Skeleton, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useBotRosterIfAny } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import {
  approvalClassLabel,
  approvalInboxCopy,
  approvalNoLongerWaiting,
  batchApprovableRows,
  refusalMessage,
  type ApprovalRow,
} from '@/lib/gateway/approvals';
import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';
import { questionHeading, type AgentQuestion, type QuestionAnswer } from '@/lib/gateway/questions';
import { LIT_INK } from '@/lib/stage/composer-light';

/** Who is asking and what for, at the top of a waiting card. */
function AskHead({ botId, name, summary, detail }: { botId?: string; name?: string; summary: string; detail?: string }) {
  return (
    <View style={styles.rowHead}>
      <Face botId={botId} size={58} tile="shield" />
      <View style={styles.rowText}>
        <Text variant="caption" color="statusConnecting">
          {`${name ?? 'An agent'} is waiting on you`}
        </Text>
        <Text variant="body" style={styles.summary}>
          {summary}
        </Text>
        {detail ? (
          <Text variant="caption" color="tertiary">
            {detail}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function QuestionAsk({
  question,
  name,
  onAnswer,
  onDecline,
}: {
  question: AgentQuestion;
  name?: string;
  onAnswer: (answer: QuestionAnswer) => Promise<void>;
  onDecline: () => Promise<void>;
}) {
  const tone = useLaneTone(question.botId);
  return (
    <LitShell botId={question.botId} waiting>
      <AskHead botId={question.botId} name={name} summary={questionHeading(question)} />
      <View style={styles.question}>
        <QuestionCard question={question} onAnswer={onAnswer} onDecline={onDecline} bare={{ tone }} />
      </View>
    </LitShell>
  );
}

function ApprovalAsk({
  row,
  name,
  disabled,
  decide,
}: {
  row: ApprovalRow;
  name?: string;
  disabled: boolean;
  decide: (approvalId: string, decision: 'approve' | 'deny') => Promise<void>;
}) {
  const tone = useLaneTone(row.botId);
  return (
    <LitShell botId={row.botId} waiting>
      <AskHead
        botId={row.botId}
        name={name}
        summary={approvalInboxCopy(row)}
        // A class the Gate could not name says nothing, so only the operation shows.
        detail={
          row.cls === 'unknown'
            ? row.operation
            : `${approvalClassLabel(row.cls)}${row.operation ? ` · ${row.operation}` : ''}`
        }
      />
      <View style={styles.actions}>
        <Button
          label="Approve"
          colors={{ fill: tone.from, ink: LIT_INK }}
          onPress={() => void decide(row.approvalId, 'approve')}
          disabled={disabled}
          style={styles.action}
        />
        <Button
          label="Deny"
          variant="secondary"
          onPress={() => void decide(row.approvalId, 'deny')}
          disabled={disabled}
          style={[styles.action, styles.deny]}
        />
      </View>
    </LitShell>
  );
}

/**
 * D1: the approval inbox. Lists the Gate's pending approvals with the class
 * the Gate assigned each one, and decides them from here — an approval no
 * longer requires the run that raised it to be open. The class is advisory
 * (the Gate already fails closed); the inbox adds no policy of its own.
 */
export function ApprovalInbox({
  heading,
  children,
}: {
  /** Shown only when something here waits. */
  heading?: ReactNode;
  /** More that waits on the operator, under the same heading. */
  children?: ReactNode;
} = {}) {
  const {
    pendingApprovals,
    pendingApprovalsState,
    pendingApprovalsError,
    refreshPendingApprovals,
    decideApproval,
    approvalBusy,
    pendingQuestions = [],
    answerQuestion = async () => undefined,
    declineQuestion = async () => undefined,
    status,
  } = useGateway();
  // Offline, the page's summary already says why the list could not be read.
  const away = status !== undefined && status !== 'connected';
  const roster = useBotRosterIfAny();
  const nameOf = (botId?: string) =>
    botId ? (roster?.bots.find((bot) => bot.id === botId)?.displayName ?? botId) : undefined;
  const [batchBusy, setBatchBusy] = useState(false);
  // How far a batch has got. A decision per row used to blank the whole inbox
  // into its own skeleton, N times for N rows, so a long batch showed no sign
  // of moving at all.
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  // What a batch left behind: how many rows it decided, how many the Gate
  // refused, and the first refusal's line. A refusal is per-row now, so the
  // rows that failed stay in the list and can be tapped again.
  const [batchFailure, setBatchFailure] = useState<{ decided: number; failed: number; reason: string } | null>(null);
  // A refused Approve/Deny (single or batch) names the failure here instead
  // of vanishing: decideApproval rejects with no catch at the provider, so
  // the card catches it, keeps the still-pending rows, and says why nothing
  // moved. A later success clears the notice. `settled` marks the one refusal
  // that is not about the decision at all — the Gate had already closed this
  // request — so the card can say so plainly and not ask for a retry.
  const [decideError, setDecideError] = useState<{ message: string; settled: boolean } | null>(null);
  // Fail closed: a batch Approve can only cover read-only rows.
  const approvable = batchApprovableRows(pendingApprovals);

  const decide = async (approvalId: string, decision: 'approve' | 'deny') => {
    setBatchFailure(null);
    try {
      await decideApproval(approvalId, decision);
      setDecideError(null);
    } catch (caught) {
      const settled = approvalNoLongerWaiting(caught);
      setDecideError({ message: refusalMessage(caught), settled });
      if (settled) {
        // The Gate says this id is gone, so the row the operator tapped is
        // dead: re-read rather than leave them tapping a row already closed.
        // Silent, like the provider's own post-decision read — the stale row
        // must leave the list, not turn the whole inbox into a skeleton on the
        // way out.
        await refreshPendingApprovals({ silent: true });
      }
    }
  };

  const decideAll = async (ids: string[], decision: 'approve' | 'deny') => {
    setBatchBusy(true);
    setBatchFailure(null);
    setBatchProgress({ done: 0, total: ids.length });
    let decided = 0;
    const failures: string[] = [];
    for (const id of ids) {
      try {
        // No per-row re-read: the Gate has one answer to give for the whole
        // batch, and the list must stay visible under the progress line.
        await decideApproval(id, decision, { refresh: false });
        decided += 1;
      } catch (caught) {
        // Keep going. One refusal must not leave the rows behind it undecided.
        // A row the Gate had already settled is named in plain language, but it
        // still counts as failed: the decision did not land.
        failures.push(refusalMessage(caught));
      }
      setBatchProgress({ done: decided + failures.length, total: ids.length });
    }
    // One re-read at the end, silent: a row refused for its own reason is still
    // pending on the Gate, so the list that lands still shows it, while a row
    // the Gate had already settled is gone from that same read.
    await refreshPendingApprovals({ silent: true });
    setBatchProgress(null);
    setBatchBusy(false);
    if (failures.length === 0) {
      setDecideError(null);
      return;
    }
    setBatchFailure({ decided, failed: failures.length, reason: failures[0] ?? 'The Gate refused this decision.' });
  };

  const rows = pendingApprovalsState !== 'loading' ? pendingApprovals : [];
  const shown =
    rows.length > 0 ||
    pendingQuestions.length > 0 ||
    (pendingApprovalsState === 'failed' && !away) ||
    !!decideError ||
    !!batchFailure ||
    !!children;
  // Nothing waiting says nothing: the page's summary does.
  if (!shown && pendingApprovalsState !== 'loading') return null;

  return (
    <View style={styles.block}>
      {shown ? heading : null}
      {decideError ? (
        <ErrorCard
          cause={decideError.message}
          affected="This approval decision"
          next={decideError.settled ? 'Nothing to decide: the Gate has already moved on.' : 'Try the decision again.'}
          onDismiss={() => setDecideError(null)}
        />
      ) : null}

      {batchFailure ? (
        <ErrorCard
          cause={batchFailure.reason}
          affected={`${batchFailure.decided} decided, ${batchFailure.failed} failed`}
          next="The rows below are still waiting — decide them again."
          onDismiss={() => setBatchFailure(null)}
        />
      ) : null}

      {/* Questions are waiting on the operator right now, so they sit above every approval. */}
      {pendingQuestions.map((question) => (
        <QuestionAsk
          key={question.questionId}
          question={question}
          name={nameOf(question.botId)}
          onAnswer={(answer) => answerQuestion(question.questionId, answer)}
          onDecline={() => declineQuestion(question.questionId)}
        />
      ))}

      {pendingApprovalsState === 'loading' ? (
        <View style={styles.pad}>
          <Skeleton width="80%" height={14} />
          <Skeleton width="56%" height={12} />
        </View>
      ) : null}

      {pendingApprovalsState === 'failed' && !away ? (
        <ErrorCard
          cause={
            pendingApprovalsError
              ? humanizeGatewayError(pendingApprovalsError).cause
              : 'Pending approvals could not be read.'
          }
          affected="The Approvals list"
          next="Retry the read."
          onRetry={() => void refreshPendingApprovals()}
        />
      ) : null}

      {/* The rows stay on screen under a failed read: the refusal says nothing
          about what the Gate is still holding. */}
      {rows.length > 0 ? (
        <>
          {batchProgress ? (
            <Text variant="caption" color="secondary" style={styles.progress}>
              {`Deciding ${batchProgress.done} of ${batchProgress.total}…`}
            </Text>
          ) : null}
          {rows.map((row) => (
            <ApprovalAsk
              key={row.approvalId}
              row={row}
              name={nameOf(row.botId)}
              disabled={batchBusy || approvalBusy === row.approvalId}
              decide={decide}
            />
          ))}
          {rows.length > 1 ? (
            <View style={styles.batch}>
              {approvable.length > 0 ? (
                <Button
                  label={`Approve ${approvable.length} read-only`}
                  size="sm"
                  variant="ghost"
                  disabled={batchBusy}
                  onPress={() => void decideAll(approvable.map((row) => row.approvalId), 'approve')}
                />
              ) : null}
              <Button
                label="Deny all"
                size="sm"
                variant="ghost"
                disabled={batchBusy}
                onPress={() => void decideAll(rows.map((row) => row.approvalId), 'deny')}
              />
            </View>
          ) : null}
        </>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 10 },
  pad: { padding: Spacing.three, gap: Spacing.two },
  question: { marginTop: 14 },
  progress: { paddingHorizontal: Spacing.one },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  summary: { fontSize: 16.5, lineHeight: 21, fontFamily: FontFamily.sansSemiBold },
  actions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  action: { flex: 1, height: 46, minHeight: 46, paddingVertical: 0, borderRadius: 16 },
  deny: { backgroundColor: 'rgba(255,255,255,0.08)', borderColor: 'transparent' },
  batch: { flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.two },
});
