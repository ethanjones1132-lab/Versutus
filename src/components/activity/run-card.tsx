import { memo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { runToneColor } from '@/components/activity/recent-runs';
import { Card, Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Radius, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { useNow } from '@/hooks/use-now';
import { watchedRunSpanMs } from '@/lib/fleet/scorecard';
import { formatDuration, formatRelativeTime } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import { runStatusCopy } from '@/lib/gateway/run-status-copy';
import type { ActivityRun } from '@/lib/gateway/runs';

export type RunCardProps = {
  run: ActivityRun;
  onStop?: (runId: string) => void;
  /**
   * Open the agentic-run transcript sheet for this run. Rendered only on
   * finished runs (a live run is already streaming its events through the
   * preview line and benefits from the in-memory summary, not a full replay).
   * Optional, so the live card stays byte-identical with the previous shape.
   */
  onOpenTranscript?: (runId: string) => void;
  /**
   * Re-run a failed / cancelled / unresolved run with the same prompt. Hidden
   * on live runs and on completed runs (an idempotent retry would just redo
   * finished work) and on runs whose prompt is empty or whitespace (there is
   * nothing to re-send). Mirrors the Activity "Start a run" card, which routes
   * through the `/run` slash command, so a Retry lands on the same code path
   * the operator reaches from chat.
   */
  onRetry?: (prompt: string) => void;
  /**
   * The gateway this surface is talking to. Retry re-sends the prompt as a
   * `/run` to the active gateway, so a run started on a different one is never
   * offered it: the work it describes is still going on that PC and a second
   * copy would land on the wrong one. Absent, or a run with no `gatewayId`,
   * leaves the affordance exactly as it was.
   */
  activeGatewayId?: string | null;
  /**
   * The row a notification tap named: the operator's eye is taken to this
   * card (the focus fold colors its edge; the card's own content is
   * unchanged). False by default, so a card without a focus is identical.
   */
  highlighted?: boolean;
};

/** Ticking elapsed label for a live run; the only per-second re-render in the card. */
function LiveElapsed({ startedAt }: { startedAt: number }) {
  const now = useNow(1000, true);
  return (
    <Text variant="micro" color="tertiary">
      {formatDuration(now - startedAt)}
    </Text>
  );
}

/** Live run monitor card: status, elapsed, latest event, expandable event log. */
export const RunCard = memo(function RunCard({ run, onStop, onOpenTranscript, onRetry, activeGatewayId, highlighted = false }: RunCardProps) {
  const tokens = useTokens();
  const [expanded, setExpanded] = useState(false);
  const live = run.status === 'running' || run.status === 'waiting-approval';
  /**
   * The row is drawn on a surface bound to another gateway: `/run` would land
   * on the active PC while this run keeps going on its own, so Retry is not
   * an offer this card may make.
   */
  const belongsToAnotherGateway = Boolean(
    run.gatewayId && activeGatewayId && run.gatewayId !== activeGatewayId,
  );
  const latestEvent = run.events.length > 0 ? run.events[run.events.length - 1] : null;
  /**
   * The span this card may print, or `null` for a run this device never watched
   * end. It is the fold's own rule (`watchedRunSpanMs`, the one the Bot
   * scorecards count a median over) rather than a second copy of it on this
   * surface: a row restored from disk carries no finish of its own — the load
   * stamps one at read time (`normalizeRestoredRuns`) — so an `unresolved` row
   * would otherwise show how long the APP was closed as how long the RUN took.
   * Its own status says this device never learned the end of it (`runs.ts:25-30`).
   */
  const span = watchedRunSpanMs(run);
  // The same words and colours as Activity's rows, so a run reads the same
  // on both screens: waiting is amber, working is violet, done is mint.
  const status = runStatusCopy(run.status);

  return (
    <Card
      variant="stage"
      padding={Spacing.three}
      style={[
        styles.card,
        {
          // An edge only where it means something: the run a notice or an
          // Activity tap named, or a failure. A resting card rings nothing.
          borderColor: highlighted
            ? tokens.accent
            : run.status === 'failed'
              ? tokens.statusDisconnected
              : 'transparent',
        },
      ]}>
      <View style={styles.header}>
        <View style={styles.who}>
          {run.botId ? (
            <BotAvatar botId={run.botId} size={28} />
          ) : (
            <View style={[styles.directTile, { backgroundColor: tokens.accentMuted }]}>
              <Icon name={{ ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' }} size={13} color="accent" />
            </View>
          )}
          <View style={[styles.dot, { backgroundColor: runToneColor(tokens, status.tone) }]} />
          <Text variant="caption" style={{ color: runToneColor(tokens, status.tone) }}>
            {status.label}
          </Text>
        </View>
        {live ? (
          <LiveElapsed startedAt={run.startedAt} />
        ) : (
          <Text variant="micro" color="tertiary">
            {span === null ? '' : `${formatDuration(span)} · `}
            {formatRelativeTime(run.finishedAt ?? run.startedAt)}
          </Text>
        )}
      </View>

      <Text variant="body" numberOfLines={expanded ? undefined : 2} style={styles.prompt}>
        {run.prompt}
      </Text>

      {live && latestEvent ? (
        <View style={[styles.ticker, { backgroundColor: tokens.backgroundInset, borderColor: tokens.borderSubtle }]}>
          <Text variant="mono" color="secondary" numberOfLines={2}>
            {latestEvent.preview || latestEvent.type}
          </Text>
        </View>
      ) : null}

      {!live && run.summary ? (
        <Text variant="caption" color="secondary" numberOfLines={expanded ? undefined : 2}>
          {run.summary}
        </Text>
      ) : null}

      {expanded && run.events.length > 0 ? (
        <ScrollView
          style={[styles.eventLog, { backgroundColor: tokens.backgroundInset, borderColor: tokens.borderSubtle }]}
          nestedScrollEnabled>
          {run.events.map((event, index) => (
            <Text key={index} variant="mono" color="tertiary" style={styles.eventLine}>
              {event.type}: {event.preview}
            </Text>
          ))}
        </ScrollView>
      ) : null}

      <View style={styles.actions}>
        {run.events.length > 0 ? (
          <PressableScale
            onPress={async () => {
              await haptics.selection();
              setExpanded((open) => !open);
            }}
            accessibilityRole="button"
            accessibilityLabel={expanded ? 'Hide event log' : 'Show event log'}
            accessibilityState={{ expanded }}
            style={styles.actionButton}>
            <Icon
              name={expanded ? { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' } : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }}
              size={12}
              color="accent"
            />
            <Text variant="caption" color="accent">
              {expanded ? 'Hide events' : `${run.events.length} ${run.events.length === 1 ? 'event' : 'events'}`}
            </Text>
          </PressableScale>
        ) : null}
        {live && onStop ? (
          <PressableScale
            onPress={async () => {
              await haptics.warning();
              onStop(run.id);
            }}
            accessibilityRole="button"
            accessibilityLabel="Stop run"
            style={styles.actionButton}>
            <Icon name={{ ios: 'stop.fill', android: 'stop', web: 'stop' }} size={11} color="statusDisconnected" />
            <Text variant="caption" color="statusDisconnected">
              Stop run
            </Text>
          </PressableScale>
        ) : null}
        {!live && onOpenTranscript ? (
          <PressableScale
            onPress={async () => {
              await haptics.selection();
              onOpenTranscript(run.id);
            }}
            accessibilityRole="button"
            accessibilityLabel="View run transcript"
            style={styles.actionButton}>
            <Icon
              name={{ ios: 'list.bullet.rectangle', android: 'list', web: 'list' }}
              size={12}
              color="accent"
            />
            <Text variant="caption" color="accent">
              View transcript
            </Text>
          </PressableScale>
        ) : null}
        {!live && onRetry && run.status !== 'complete' && run.prompt.trim() && !belongsToAnotherGateway ? (
          <PressableScale
            onPress={async () => {
              await haptics.selection();
              onRetry(run.prompt);
            }}
            accessibilityRole="button"
            accessibilityLabel="Retry run"
            style={styles.actionButton}>
            <Icon
              name={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
              size={12}
              color="accent"
            />
            <Text variant="caption" color="accent">
              Retry run
            </Text>
          </PressableScale>
        ) : null}
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    gap: Spacing.two,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  who: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flexShrink: 1,
  },
  directTile: {
    width: 28,
    height: 28,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  prompt: {
    fontFamily: FontFamily.sans,
    fontSize: 16,
    lineHeight: 22,
  },
  ticker: {
    borderRadius: Radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  eventLog: {
    borderRadius: Radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    padding: Spacing.two,
    maxHeight: 200,
  },
  eventLine: {
    paddingVertical: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    minHeight: 44,
  },
});
