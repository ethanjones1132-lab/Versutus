import { useId, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { QuestionCard } from '@/components/chat/question-card';
import { Button, ErrorCard, Icon, Skeleton, Text } from '@/components/ui';
import { FontFamily, Radius, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { approvalClassLabel, approvalInboxCopy, batchApprovableRows } from '@/lib/gateway/approvals';
import { BRAND_TONE } from '@/lib/stage/lamp';

const GLOW_W = 260;
const GLOW_H = 180;

/**
 * A refused decision is usually about the decision — a scope or auth refusal
 * the operator has to read the Gate's own sentence for. One refusal is not:
 * the approval was already settled while this list still showed it (decided on
 * another device, the run that raised it ended, the Gate's own timeout), so
 * `approval.approve` / `approval.deny` answers 404 `unknown_approval` with
 * `Unknown approval "<id>"`. Quoted that way the Gate's sentence reads as a bug
 * in the operator's own tap, and the row it names is already dead.
 */
const SETTLED_APPROVAL_NOTICE =
  'This request is no longer waiting — the Gate already settled it or it expired.';

/** The Gate's own sentence for that one refusal, for a rejection that lost its code. */
const UNKNOWN_APPROVAL_SENTENCE = /^Unknown approval "[^"]*"$/;

/**
 * Whether a refused decision is the "no longer waiting" outcome rather than a
 * refusal of the decision itself.
 *
 * The Gate's machine-readable code decides it whenever the rejection carries
 * one (`GatewayRpcError` from the RPC route, `GatewayHttpError` from a plain
 * route), so an auth or scope refusal that happens to quote these words is
 * never rewritten into the wrong story. Only an error with no code at all —
 * a transport that dropped it — falls back to the Gate's exact sentence.
 */
function approvalNoLongerWaiting(caught: unknown): boolean {
  const code = (caught as { code?: unknown } | null | undefined)?.code;
  if (typeof code === 'string' && code.trim()) return code.trim() === 'unknown_approval';
  if (!(caught instanceof Error)) return false;
  return UNKNOWN_APPROVAL_SENTENCE.test(caught.message.trim());
}

/**
 * The line a refused decision is named with: plain language for the settled
 * case, and the Gate's own message unchanged for every other refusal.
 */
function refusalMessage(caught: unknown): string {
  if (approvalNoLongerWaiting(caught)) return SETTLED_APPROVAL_NOTICE;
  return caught instanceof Error ? caught.message : String(caught);
}

/**
 * The one thing on Activity that needs the operator is lit by whoever is
 * asking: a soft pool of the requesting Bot's crest light in the row's upper
 * left, the way the lamp lights a Bot's own thread.
 */
function RequesterGlow({ botId }: { botId?: string }) {
  const id = `ask-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const crest = useBotCrest(botId ?? '');
  const tone = botId ? crest.tone : BRAND_TONE;
  return (
    <View pointerEvents="none" style={styles.glow}>
      <Svg width={GLOW_W} height={GLOW_H}>
        <Defs>
          <RadialGradient id={id} cx="18%" cy="22%" rx="62%" ry="70%" fx="18%" fy="22%">
            <Stop offset="0" stopColor={tone.from} stopOpacity={0.2} />
            <Stop offset="0.5" stopColor={tone.to} stopOpacity={0.08} />
            <Stop offset="1" stopColor={tone.to} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width={GLOW_W} height={GLOW_H} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

/**
 * D1: the approval inbox. Lists the Gate's pending approvals with the class
 * the Gate assigned each one, and decides them from here — an approval no
 * longer requires the run that raised it to be open. The class is advisory
 * (the Gate already fails closed); the inbox adds no policy of its own.
 */
export function ApprovalInbox() {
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
  } = useGateway();
  const tokens = useTokens();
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

  return (
    <View style={[styles.group, { backgroundColor: tokens.stagePanel }]}>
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

      {/* Questions are waiting on the operator right now, so they sit above
          every approval row and keep the empty caption from claiming nothing
          needs an answer. */}
      {pendingQuestions.length > 0 ? (
        <View style={styles.questions}>
          {pendingQuestions.map((question) => (
            <View key={question.questionId} style={styles.question}>
              <QuestionCard
                question={question}
                onAnswer={(answer) => answerQuestion(question.questionId, answer)}
                onDecline={() => declineQuestion(question.questionId)}
              />
            </View>
          ))}
        </View>
      ) : null}

      {pendingApprovalsState === 'loading' ? (
        <View style={styles.pad}>
          <Skeleton width="80%" height={14} />
          <Skeleton width="56%" height={12} />
        </View>
      ) : null}

      {pendingApprovalsState === 'failed' ? (
        <ErrorCard
          cause={pendingApprovalsError ?? 'Pending approvals could not be read.'}
          affected="The Approvals list"
          next="Retry the read."
          onRetry={() => void refreshPendingApprovals()}
        />
      ) : null}

      {pendingApprovalsState === 'unavailable' ? (
        <View style={styles.quiet}>
          <Text variant="caption" color="secondary">
            Connect to a gateway to check approvals.
          </Text>
        </View>
      ) : null}

      {/* The rows stay on screen under a failed read: the refusal says nothing
          about what the Gate is still holding, and a half-decided approval that
          vanished took its context with it. Only `ready` may claim the list is
          settled, so a `loading` skeleton still stands in for it. */}
      {pendingApprovalsState === 'ready' && pendingApprovals.length === 0 && pendingQuestions.length === 0 ? (
        <View style={styles.quiet}>
          <Icon name={{ ios: 'checkmark.circle', android: 'check_circle', web: 'check_circle' }} size={18} color="statusConnected" />
          <Text variant="caption" color="secondary">
            No approvals are waiting.
          </Text>
        </View>
      ) : pendingApprovalsState !== 'loading' && pendingApprovals.length > 0 ? (
        <>
          {batchProgress ? (
            <View style={styles.quiet}>
              <Text variant="caption" color="secondary">
                {`Deciding ${batchProgress.done} of ${batchProgress.total}…`}
              </Text>
            </View>
          ) : null}
          {pendingApprovals.map((row, index) => (
            <View
              key={row.approvalId}
              style={[
                styles.row,
                index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: tokens.borderSubtle } : null,
              ]}>
              <RequesterGlow botId={row.botId} />
              <View style={styles.rowHead}>
                {row.botId ? (
                  <BotAvatar botId={row.botId} size={40} />
                ) : (
                  <View style={[styles.shield, { backgroundColor: tokens.backgroundRaised }]}>
                    <Icon name={{ ios: 'checkmark.shield', android: 'verified_user', web: 'verified_user' }} size={16} color="statusConnecting" />
                  </View>
                )}
                <View style={styles.rowText}>
                  <Text variant="body" style={styles.summary}>
                    {approvalInboxCopy(row)}
                  </Text>
                  <Text variant="caption" color="tertiary">
                    {approvalClassLabel(row.cls)}
                    {row.operation ? ` · ${row.operation}` : ''}
                  </Text>
                </View>
              </View>
              <View style={styles.actions}>
                <Button
                  label="Deny"
                  size="sm"
                  variant="secondary"
                  onPress={() => void decide(row.approvalId, 'deny')}
                  disabled={batchBusy || approvalBusy === row.approvalId}
                  style={styles.action}
                />
                <Button
                  label="Approve"
                  size="sm"
                  onPress={() => void decide(row.approvalId, 'approve')}
                  disabled={batchBusy || approvalBusy === row.approvalId}
                  style={styles.action}
                />
              </View>
            </View>
          ))}
          {pendingApprovals.length > 1 ? (
            <View style={[styles.batch, { borderTopColor: tokens.borderSubtle }]}>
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
                onPress={() => void decideAll(pendingApprovals.map((row) => row.approvalId), 'deny')}
              />
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // One grouped block: each approval is a row, told from the next by a quiet
  // inset rule — the group is the card, the rows are not boxed again.
  group: { borderRadius: Radius.lg, overflow: 'hidden' },
  pad: { padding: Spacing.three, gap: Spacing.two },
  questions: {
    gap: Spacing.two,
  },
  question: {
    paddingHorizontal: Spacing.three - 2,
    paddingTop: Spacing.three - 2,
  },
  quiet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
  },
  row: {
    gap: Spacing.three - 4,
    paddingHorizontal: Spacing.three - 2,
    paddingVertical: Spacing.three - 2,
  },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.three - 4 },
  glow: { position: 'absolute', left: 0, top: 0, width: GLOW_W, height: GLOW_H },
  shield: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  summary: { fontSize: 16, lineHeight: 22, fontFamily: FontFamily.sans },
  actions: { flexDirection: 'row', gap: Spacing.two, paddingLeft: 52 },
  action: { flex: 1 },
  batch: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
