import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { ApprovalDecisionCard } from '@/components/activity/approval-decision-card';
import { ApprovalInbox } from '@/components/activity/approval-inbox';
import { BlockHeading } from '@/components/activity/block-heading';
import { DayTimeline } from '@/components/activity/day-timeline';
import { FinishedList, type SessionTarget } from '@/components/activity/finished-list';
import { UpNext } from '@/components/activity/up-next';
import { WorkingNow } from '@/components/activity/working-now';
import { ErrorCard, Text } from '@/components/ui';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import type { useActivityDay } from '@/hooks/use-activity-day';
import { useNow } from '@/hooks/use-now';
import { foldDay, withFeedBots, type DayMark } from '@/lib/activity/day-spans';
import { runIsInFlight } from '@/lib/activity/run-partition';
import { activitySummary } from '@/lib/activity/summary';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import type { TurnMeta } from '@/lib/gateway/turns';

const NO_TURNS: TurnMeta[] = [];

/** The Activity page's blocks. A block with nothing to show is absent. */
export function ActivityPage({
  day,
  focused,
  onOpenRun,
  onOpenSession,
  onAllRoutines,
}: {
  day: ReturnType<typeof useActivityDay>;
  focused: boolean;
  onOpenRun: (runId: string) => void;
  onOpenSession: (target: SessionTarget) => void;
  onAllRoutines: () => void;
}) {
  const {
    activeGateway,
    status,
    activityRunsForActiveGateway: runs,
    pendingApprovals,
    pendingQuestions = [],
    pendingRunApproval,
    resolveRunApproval,
    stopActivityRun,
  } = useGateway();
  const roster = useBotRoster();
  const gatewayId = activeGateway?.id;
  // For one render after a switch the roster is still the last Gate's.
  const bots = roster.gatewayId && roster.gatewayId !== gatewayId ? [] : roster.bots;
  const { defaultId } = useBotHome(gatewayId);
  const connected = status === 'connected';
  const feed = day.activity.feed;
  const routines = day.routines.feed;
  const turns = withFeedBots(day.turns ?? NO_TURNS, feed?.items ?? []);
  const now = useNow(30_000, focused, day.activity.feed ?? day.turns);

  const nameOf = (botId?: string) =>
    botId ? (bots.find((bot) => bot.id === botId)?.displayName ?? botId) : undefined;
  const liveTurns = connected ? turns.filter((turn) => turn.status === 'running') : NO_TURNS;
  const working = runs.filter((run) => runIsInFlight(run) && run.status !== 'waiting-approval');
  const waiting =
    pendingApprovals.length +
    pendingQuestions.length +
    (pendingRunApproval && !pendingApprovals.some((row) => row.runId === pendingRunApproval.runId) ? 1 : 0);

  const fold = useMemo(() => {
    const input = {
      now,
      turns: day.turns,
      runs,
      items: feed?.items ?? [],
      routines: routines?.routines ?? [],
    };
    return { marks: foldDay(input), todayMarks: foldDay({ ...input, since: new Date(now).setHours(0, 0, 0, 0) }) };
  }, [now, day.turns, runs, feed, routines]);

  const nothingRead = !feed && !routines && !turns.length && !runs.length;
  const summary = connected
    ? activitySummary(waiting, working.filter((run) => run.status === 'running').length + liveTurns.length)
    : nothingRead
      ? 'Connect to a gateway to see activity.'
      : 'Not connected. Showing what this phone last saw.';

  const titleOf = (turn: TurnMeta) =>
    feed?.items.find(
      (item) =>
        item.kind === 'session' &&
        !!turn.sessionId &&
        item.sessionId === turn.sessionId &&
        (!turn.backendId || turn.backendId === item.backendId),
    )?.title ?? 'Chat';
  const sessionOf = (mark: DayMark): SessionTarget | undefined =>
    (mark.kind === 'turn' || mark.kind === 'session') && mark.sessionId && mark.backendId
      ? { sessionId: mark.sessionId, backendId: mark.backendId, ...(mark.botId ? { botId: mark.botId } : {}) }
      : undefined;
  const appRun = (mark: DayMark) => mark.kind === 'run' && runs.some((run) => run.id === mark.runId);
  const openMark = (mark: DayMark) => {
    const session = sessionOf(mark);
    if (session) onOpenSession(session);
    else if (mark.kind === 'routine') onAllRoutines();
    else if (mark.runId) onOpenRun(mark.runId);
  };

  return (
    <View style={styles.page}>
      <Text variant="callout" color="secondary">{summary}</Text>

      <ApprovalInbox heading={<BlockHeading>Waiting on you</BlockHeading>}>
        {pendingRunApproval ? (
          <ApprovalDecisionCard
            runId={pendingRunApproval.runId}
            prompt={pendingRunApproval.prompt}
            onResolve={(approved, feedback) => resolveRunApproval(approved, feedback)}
          />
        ) : null}
      </ApprovalInbox>

      {!day.activity.loaded && day.activity.failed ? (
        <ErrorCard
          cause={day.activity.error ?? 'Activity could not be read.'}
          affected="Today's activity"
          next="Retry the read."
          onRetry={() => void day.readActivity()}
        />
      ) : null}

      {connected || !nothingRead ? (
        <DayTimeline
          now={now}
          marks={fold.marks}
          todayMarks={fold.todayMarks}
          bots={bots}
          defaultBotId={resolveDefaultBot(defaultId, bots)?.id}
          backends={[...(feed?.backends ?? []), ...(routines?.backends ?? [])].filter(
            (backend, index, all) => all.findIndex((other) => other.id === backend.id) === index,
          )}
          focused={focused}
          loading={connected && !day.activity.loaded && !day.activity.failed}
          journal={day.turns === null ? 'none' : day.turnsFailed ? 'failed' : 'kept'}
          emptyProven={!!feed && feed.backends.every((backend) => backend.status === 'complete')}
          canOpen={(mark) => !!sessionOf(mark) || appRun(mark) || mark.kind === 'routine'}
          onOpen={openMark}
        />
      ) : null}

      <WorkingNow
        runs={working}
        turns={liveTurns}
        focused={focused}
        nameOf={nameOf}
        titleOf={titleOf}
        onOpenRun={onOpenRun}
        onOpenSession={onOpenSession}
        onStop={stopActivityRun}
      />

      <UpNext state={day.routines} connected={connected} now={now} onAll={onAllRoutines} />

      <FinishedList
        runs={runs}
        activity={day.activity}
        turns={liveTurns}
        now={now}
        connected={connected}
        nameOf={nameOf}
        onOpenRun={onOpenRun}
        onOpenSession={onOpenSession}
      />
    </View>
  );
}

const styles = StyleSheet.create({ page: { gap: 26 } });
