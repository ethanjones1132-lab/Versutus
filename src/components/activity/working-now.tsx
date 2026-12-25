import { Pressable, StyleSheet, View } from 'react-native';

import { BlockHeading } from '@/components/activity/block-heading';
import { Face, LitShell } from '@/components/activity/lit-shell';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { useNow } from '@/hooks/use-now';
import { elapsedClock } from '@/lib/activity/summary';
import type { ActivityRun } from '@/lib/gateway/runs';
import type { TurnMeta } from '@/lib/gateway/turns';
import { haptics } from '@/lib/haptics';

type Card = {
  key: string;
  botId?: string;
  mark?: string;
  title: string;
  line: string;
  unknown?: boolean;
  startedAt?: number;
  open?: () => void;
  stop?: () => void;
  stopName?: string;
};

/** Runs still in flight that do not wait on the operator, then live chat turns. */
export function WorkingNow({
  runs,
  turns,
  focused,
  nameOf,
  titleOf,
  markOf,
  onOpenRun,
  onOpenSession,
  onStop,
}: {
  runs: ActivityRun[];
  turns: TurnMeta[];
  focused: boolean;
  nameOf: (botId?: string) => string | undefined;
  titleOf: (turn: TurnMeta) => string;
  markOf: (backendId?: string | null) => string | undefined;
  onOpenRun: (runId: string) => void;
  onOpenSession: (target: { sessionId: string; backendId: string; botId?: string }) => void;
  onStop: (runId: string) => void;
}) {
  const tokens = useTokens();
  const cards: Card[] = [
    ...runs.map((run): Card => {
      const unknown = run.status === 'unresolved';
      return {
        key: `run:${run.id}`,
        botId: run.botId,
        title: run.prompt,
        line: unknown ? 'Outcome unknown' : run.events[run.events.length - 1]?.preview || 'Working',
        unknown,
        startedAt: unknown ? undefined : run.startedAt,
        open: () => onOpenRun(run.id),
        stop: run.status === 'running' ? () => onStop(run.id) : undefined,
        stopName: nameOf(run.botId) ?? run.prompt,
      };
    }),
    ...turns.map((turn): Card => {
      const { sessionId, backendId } = turn;
      const botId = turn.botId ?? undefined;
      return {
        key: `turn:${turn.turnId}`,
        botId,
        mark: markOf(backendId),
        title: titleOf(turn),
        line: 'Replying to you',
        startedAt: turn.startedAt,
        open:
          sessionId && backendId
            ? () => onOpenSession({ sessionId, backendId, ...(botId ? { botId } : {}) })
            : undefined,
      };
    }),
  ];
  const ticking = cards.some((card) => card.startedAt !== undefined);
  const now = useNow(1000, focused && ticking, cards.length);
  if (!cards.length) return null;

  return (
    <View style={styles.block}>
      <BlockHeading>Working now</BlockHeading>
      {cards.map((card) => (
        <LitShell key={card.key} botId={card.botId} working={!card.unknown} padding={14}>
          {card.open ? (
            <Pressable
              onPress={() => {
                void haptics.selection();
                card.open?.();
              }}
              accessibilityRole="button"
              accessibilityLabel={`${card.title}. ${card.line}`}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          <View pointerEvents="box-none" style={styles.row}>
            <View pointerEvents="none">
              <Face botId={card.botId} mark={card.mark} size={58} mood="thinking" />
            </View>
            <View pointerEvents="none" style={styles.text}>
              <Text variant="body" numberOfLines={2} style={styles.title}>{card.title}</Text>
              <Text color="secondary" numberOfLines={1} style={styles.line}>{card.line}</Text>
            </View>
            {card.startedAt !== undefined ? (
              <Text variant="caption" color="secondary" style={styles.clock}>
                {elapsedClock(now - card.startedAt)}
              </Text>
            ) : null}
            {card.stop ? (
              <PressableScale
                onPress={() => {
                  void haptics.selection();
                  card.stop?.();
                }}
                accessibilityRole="button"
                accessibilityLabel={`Stop ${card.stopName}`}
                style={styles.stop}>
                <Icon name={{ ios: 'stop.fill', android: 'stop', web: 'stop' }} size={18} color={tokens.textPrimary} />
              </PressableScale>
            ) : null}
          </View>
        </LitShell>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16.5, lineHeight: 21, fontFamily: FontFamily.sansSemiBold },
  line: { fontSize: 14, lineHeight: 19 },
  clock: { fontVariant: ['tabular-nums'] },
  stop: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
});
