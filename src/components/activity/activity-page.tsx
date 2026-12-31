import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

import { ApprovalDecisionCard } from '@/components/activity/approval-decision-card';
import { ApprovalInbox } from '@/components/activity/approval-inbox';
import { BriefLink } from '@/components/brief/brief-link';
import { CrewStage } from '@/components/activity/crew-stage';
import { BlockHeading } from '@/components/activity/block-heading';
import { DayAway, DayTimeline } from '@/components/activity/day-timeline';
import { FinishedList, type SessionTarget } from '@/components/activity/finished-list';
import { hermesBackends, nextWake, UpNext, withGateRoutines } from '@/components/activity/up-next';
import { WorkingNow } from '@/components/activity/working-now';
import { ErrorCard } from '@/components/ui';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import type { useActivityDay } from '@/hooks/use-activity-day';
import { useNow } from '@/hooks/use-now';
import { backendBook, behindLine, gapLine, UNTITLED_SESSION, untitledName } from '@/lib/activity/backends';
import { foldDay, withFeedBots, type DayMark } from '@/lib/activity/day-spans';
import { runIsInFlight } from '@/lib/activity/run-partition';
import { activitySaid, longWait, type ActivitySaid } from '@/lib/activity/summary';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';
import type { TurnMeta } from '@/lib/gateway/turns';
import { awayLine } from '@/lib/home/greeting';
import { underBot } from '@/lib/gateway/bots';
import { gatewayName } from '@/lib/gateway/gateway-name';

const NO_TURNS: TurnMeta[] = [];

/** The Activity page's blocks. A block with nothing to show is absent. */
export function ActivityPage({
  day,
  focused,
  onOpenRun,
  onOpenSession,
  onAllRoutines,
  onAddGateway,
}: {
  day: ReturnType<typeof useActivityDay>;
  focused: boolean;
  onOpenRun: (runId: string) => void;
  onOpenSession: (target: SessionTarget) => void;
  onAllRoutines: (mode?: 'setup' | 'list') => void;
  onAddGateway: () => void;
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
    gateways,
    backends: runtimes = [],
    retryAutoConnect,
  } = useGateway();
  const roster = useBotRoster();
  const gatewayId = activeGateway?.id;
  // For one render after a switch the roster is still the last Gate's.
  const bots = roster.gatewayId && roster.gatewayId !== gatewayId ? [] : roster.bots;
  const { defaultId } = useBotHome(gatewayId);
  const connected = status === 'connected';
  // Work no Bot claims is its tool's own Bot's, so no row goes faceless.
  const read = day.activity.feed;
  const feed = useMemo(
    () => read && { ...read, items: read.items.map((item) => (item.kind === 'session' ? underBot(item, bots) : item)) },
    [read, bots],
  );
  const { routines: known } = useRoutines();
  const routineState = useMemo(() => withGateRoutines(day.routines, known), [day.routines, known]);
  const routines = routineState.feed;
  const turns = withFeedBots(day.turns ?? NO_TURNS, feed?.items ?? []).map((turn) => underBot(turn, bots));
  const now = useNow(30_000, focused, day.away ?? day.activity.feed ?? day.turns);

  const nameOf = (botId?: string) =>
    botId ? (bots.find((bot) => bot.id === botId)?.displayName ?? botId) : undefined;
  const backends = [...(feed?.backends ?? []), ...(routines?.backends ?? [])].filter(
    (backend, index, all) => all.findIndex((other) => other.id === backend.id) === index,
  );
  const book = backendBook(backends);
  const liveTurns = connected ? turns.filter((turn) => turn.status === 'running') : NO_TURNS;
  // Offline, nothing is known to be still going.
  const working = connected
    ? runs.filter((run) => runIsInFlight(run) && run.status !== 'waiting-approval')
    : [];
  const waiting =
    pendingApprovals.length +
    pendingQuestions.length +
    (pendingRunApproval && !pendingApprovals.some((row) => row.runId === pendingRunApproval.runId) ? 1 : 0);

  const marks = useMemo(
    () => foldDay({ now, turns: day.turns, runs, items: feed?.items ?? [], routines: routines?.routines ?? [], away: day.away }),
    [now, day.turns, runs, feed, routines, day.away],
  );

  const nothingRead = !feed && !routines && !turns.length && !runs.length;
  const noGateway = !activeGateway && gateways?.length === 0;
  const pcName = gatewayName(activeGateway);
  const reaching = status === 'connecting' || status === 'reconnecting';
  const gone = awayLine(pcName, status);
  const busy = working.filter((run) => run.status === 'running').length + liveTurns.length;
  // Quiet is only known once the turns and the feed have both answered.
  const unread = !day.turnsRead || day.reading || (!day.activity.loaded && !day.activity.failed);
  // A day with a part unread cannot be called quiet.
  const gap = feed ? (gapLine(feed.backends) ?? (day.behind ? behindLine(feed.backends) : undefined)) : undefined;
  const gapInSummary = !noGateway && connected && !unread && !waiting && !busy && !!gap;
  const wake = connected ? nextWake(routines?.routines ?? [], hermesBackends(runtimes), now) : undefined;
  const wakes = wake ? `${nameOf(wake.botId) ?? wake.name} wakes in ${longWait(wake.at - now)}` : undefined;
  const said = ((): ActivitySaid => {
    if (noGateway) return { before: 'No gateway ', mark: 'yet' };
    if (!connected) return { before: gone, mark: '', ...(nothingRead ? {} : { under: 'Showing what this phone last saw.' }) };
    if (!waiting && !busy && unread) return { before: 'Reading ', mark: 'the day', after: '…' };
    if (gapInSummary) return { before: 'Part of the day ', mark: 'is missing', under: gap };
    return activitySaid({ waiting, working: busy, wakes });
  })();
  // Who stands in front: whoever waits on you, then whoever works, then who wakes next.
  const waitingBot =
    pendingApprovals.find((row) => row.botId)?.botId ?? pendingQuestions.find((question) => question.botId)?.botId;
  const workingBot =
    working.find((run) => run.botId)?.botId ?? liveTurns.find((turn) => turn.botId)?.botId ?? undefined;
  const leadId = (waitingBot ?? workingBot ?? wake?.botId) || resolveDefaultBot(defaultId, bots)?.id;

  const titleOf = (turn: TurnMeta) => {
    const title =
      feed?.items.find(
        (item) =>
          item.kind === 'session' &&
          !!turn.sessionId &&
          item.sessionId === turn.sessionId &&
          (!turn.backendId || turn.backendId === item.backendId),
      )?.title ?? 'Chat';
    return title === UNTITLED_SESSION
      ? untitledName(nameOf(turn.botId ?? undefined) ?? book.name(turn.backendId))
      : title;
  };
  const sessionOf = (mark: DayMark): SessionTarget | undefined =>
    (mark.kind === 'turn' || mark.kind === 'session') && mark.sessionId && mark.backendId
      ? { sessionId: mark.sessionId, backendId: mark.backendId, ...(mark.botId ? { botId: mark.botId } : {}) }
      : undefined;
  const appRun = (mark: DayMark) => mark.kind === 'run' && runs.some((run) => run.id === mark.runId);
  const openMark = (mark: DayMark) => {
    const session = sessionOf(mark);
    if (session) onOpenSession(session);
    else if (mark.kind === 'routine') onAllRoutines('list');
    else if (mark.runId) onOpenRun(mark.runId);
  };

  return (
    <View style={styles.page}>
      <View style={styles.stage}>
        <CrewStage bots={bots} leadId={leadId} busy={busy > 0 && !waitingBot} active={focused} said={said} />
      </View>

      <ApprovalInbox heading={<BlockHeading>Waiting on you</BlockHeading>}>
        {pendingRunApproval ? (
          <ApprovalDecisionCard
            runId={pendingRunApproval.runId}
            prompt={pendingRunApproval.prompt}
            onResolve={(approved, feedback) => resolveRunApproval(approved, feedback)}
          />
        ) : null}
      </ApprovalInbox>

      {connected ? <BriefLink focused={focused} /> : null}

      {connected && !day.activity.loaded && day.activity.failed ? (
        <ErrorCard
          cause={day.activity.error ? humanizeGatewayError(day.activity.error).cause : 'Activity could not be read.'}
          affected="Today's activity"
          next="Retry the read."
          onRetry={() => void day.readActivity()}
        />
      ) : null}

      {noGateway || (!connected && nothingRead) ? (
        <DayAway
          text={
            noGateway
              ? "Your Bots' day shows here once a gateway is connected."
              : `Your Bots' day shows here once ${pcName} answers.`
          }
          action={noGateway ? 'Add a gateway' : 'Reconnect'}
          disabled={!noGateway && reaching}
          onPress={noGateway ? onAddGateway : () => void retryAutoConnect()}
        />
      ) : (
        <DayTimeline
          now={now}
          marks={marks}
          bots={bots}
          backends={backends}
          focused={focused}
          loading={connected && !day.activity.failed && (!day.activity.loaded || day.reading)}
          journal={day.turns === null ? 'none' : day.turnsFailed ? 'failed' : 'kept'}
          emptyProven={!!feed && feed.backends.every((backend) => backend.status === 'complete' && !backend.reading)}
          canOpen={(mark) => !!sessionOf(mark) || appRun(mark) || mark.kind === 'routine'}
          onOpen={openMark}
        />
      )}

      <WorkingNow
        runs={working}
        turns={liveTurns}
        focused={focused}
        nameOf={nameOf}
        titleOf={titleOf}
        markOf={book.mark}
        onOpenRun={onOpenRun}
        onOpenSession={onOpenSession}
        onStop={stopActivityRun}
      />

      <FinishedList
        runs={runs}
        activity={{ ...day.activity, feed }}
        turns={liveTurns}
        now={now}
        connected={connected}
        nameOf={nameOf}
        book={book}
        hermes={hermesBackends(runtimes)}
        onOpenRun={onOpenRun}
        onOpenSession={onOpenSession}
        gapsSaid={gapInSummary}
      />

      <UpNext state={routineState} connected={connected} now={now} book={book} onAll={onAllRoutines} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: 30 },
  // The floor runs the width of the screen, past the page's own margin.
  stage: { marginHorizontal: -24, marginBottom: -6 },
});
