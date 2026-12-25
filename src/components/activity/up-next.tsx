import { useRef, useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { plainCause } from '@/lib/gateway/error-humanizer';
import { BlockHeading } from '@/components/activity/block-heading';
import { Face } from '@/components/activity/lit-shell';
import { Icon, PressableScale, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useTokens } from '@/hooks/use-tokens';
import type { RoutineState } from '@/hooks/use-activity-day';
import { gapLine, type BackendBook } from '@/lib/activity/backends';
import { clockTime } from '@/lib/activity/day-spans';
import { routineIdentity, type RoutineEntry, type RoutineFeed } from '@/lib/gateway/activity-feed';
import { haptics } from '@/lib/haptics';
import { deviceHour12, scheduleLine } from '@/lib/routines/day-arc';
import { activityEntry, GATE_KEEPER, homeBotId, type RoutineItem } from '@/lib/routines/routine-list';

const SHOWN = 4;

/** What a flipped switch shows until the next read. */
type Flip = { feed?: RoutineFeed; paused: boolean; busy: boolean; error?: string };

function nextAt(routine: RoutineEntry): number {
  return routine.nextRunAt ? Date.parse(routine.nextRunAt) : NaN;
}

/** The Bots' own routines and those the Gate keeps, as one list. */
export function withGateRoutines(state: RoutineState, known: readonly RoutineItem[]): RoutineState {
  const own = known.filter((item) => item.source === 'gate').map(activityEntry);
  if (own.length === 0) return state;
  const feed = state.feed ?? { generatedAt: new Date().toISOString(), backends: [], routines: [] };
  return { ...state, feed: { ...feed, routines: [...own, ...feed.routines] } };
}

const onTap = (routine: RoutineEntry) => routine.backendId === GATE_KEEPER && !routine.schedule;

/** Enabled by next run, then those with no known time, then paused. */
function upNext(routines: readonly RoutineEntry[]): RoutineEntry[] {
  const rank = (routine: RoutineEntry) => (routine.paused ? 2 : Number.isFinite(nextAt(routine)) ? 0 : 1);
  return routines
    .filter((routine) => !onTap(routine))
    .sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? nextAt(a) - nextAt(b) : 0))
    .slice(0, SHOWN);
}

function caption(routine: RoutineEntry, paused: boolean, now: number): string {
  if (paused) return 'Paused';
  const at = nextAt(routine);
  const schedule = routine.scheduleDisplay
    ?? (routine.schedule ? scheduleLine({ cron: routine.schedule, paused: false, steps: 1, hour12: deviceHour12() }) : '');
  if (!Number.isFinite(at)) return schedule;
  const day = (stamp: number) => new Date(stamp).setHours(0, 0, 0, 0);
  const days = Math.round((day(at) - day(now)) / 86_400_000);
  if (days === 0) return `Today, ${clockTime(at)}`;
  if (days === 1) return `Tomorrow, ${clockTime(at)}`;
  if (days > 1 && days < 7) return `${new Date(at).toLocaleDateString([], { weekday: 'short' })}, ${clockTime(at)}`;
  return schedule;
}

export function UpNext({
  state,
  connected,
  now,
  book,
  onAll,
}: {
  state: RoutineState;
  connected: boolean;
  now: number;
  book: BackendBook;
  onAll: (mode?: 'setup' | 'list') => void;
}) {
  const { botJobs, backends = [] } = useGateway();
  // Hermes runs a routine that names no Bot as its own first one, as Routines shows it.
  const hermes = new Set(backends.filter((backend) => backend.adapterId === 'hermes').map((backend) => backend.id));
  const { routines: known, pause, resume } = useRoutines();
  const tokens = useTokens();
  const [flips, setFlips] = useState<Record<string, Flip>>({});
  // One request at a time per routine, decided before React re-renders.
  const busy = useRef(new Set<string>());

  const feed = state.feed;
  const failed = !state.loaded && state.failed && state.kind !== 'unsupported';
  if (!feed && !failed) return null;

  const flip = async (routine: RoutineEntry, was: boolean, paused: boolean) => {
    const id = routineIdentity(routine);
    if (busy.current.has(id)) return;
    busy.current.add(id);
    const set = (next: Omit<Flip, 'feed'>) => setFlips((all) => ({ ...all, [id]: { feed, ...next } }));
    set({ paused, busy: true });
    try {
      const own = routine.backendId === GATE_KEEPER
        ? known.find((item) => item.source === 'gate' && item.id === routine.id)
        : undefined;
      if (own) await (paused ? pause(own) : resume(own));
      else await botJobs.pause(routine.id, paused, { backendId: routine.backendId, botId: routine.scopeBotId ?? null });
      set({ paused, busy: false });
    } catch (caught) {
      set({ paused: was, busy: false, error: plainCause(caught) });
    } finally {
      busy.current.delete(id);
    }
  };

  const total = feed?.routines.length ?? 0;
  // With none to show and some unread, nothing says there are none.
  const gap = feed && total === 0 ? gapLine(feed.backends, 'routines') : undefined;
  const allLabel = feed && total === 0 && !gap ? 'Set up a routine' : 'All routines';

  return (
    <View style={styles.block}>
      <BlockHeading>Up next</BlockHeading>
      {failed ? (
        <Text variant="caption" color="tertiary" style={styles.note}>Routines could not be read.</Text>
      ) : null}
      {gap ? <Text variant="caption" color="tertiary" style={styles.note}>{gap}</Text> : null}
      {upNext(feed?.routines ?? []).map((routine) => {
        const id = routineIdentity(routine);
        const held = flips[id];
        const own = held && (held.busy || held.feed === feed) ? held : undefined;
        const paused = own ? own.paused : routine.paused;
        const disabled = !connected || !!own?.busy;
        return (
          <View key={id}>
            <View testID="routine-row" style={styles.row}>
              <View style={[styles.main, paused && styles.dim]}>
                <Face botId={routine.botId ?? (hermes.has(routine.backendId) ? homeBotId(routine) : undefined)} mark={book.mark(routine.backendId)} size={42} />
                <View style={styles.text}>
                  <Text variant="callout" numberOfLines={2}>{routine.name}</Text>
                  <Text variant="caption" color="secondary" numberOfLines={1}>{caption(routine, paused, now)}</Text>
                </View>
              </View>
              <Switch
                value={!paused}
                onValueChange={(on) => void flip(routine, paused, !on)}
                disabled={disabled}
                trackColor={{ true: tokens.accent, false: tokens.controlTrackOff }}
                thumbColor={tokens.textPrimary}
                accessibilityLabel={routine.name}
                accessibilityState={{ checked: !paused, disabled }}
              />
            </View>
            {own?.error ? (
              <Text variant="caption" color="statusDisconnected" style={styles.refused}>{own.error}</Text>
            ) : null}
          </View>
        );
      })}
      <PressableScale
        onPress={() => {
          void haptics.selection();
          onAll(allLabel === 'Set up a routine' ? 'setup' : 'list');
        }}
        accessibilityRole="button"
        accessibilityLabel={total ? `${allLabel}, ${total}` : allLabel}
        style={[styles.row, styles.all]}>
        <Text variant="callout" style={styles.text}>{allLabel}</Text>
        {total ? <Text variant="caption" color="tertiary">{String(total)}</Text> : null}
        <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={18} color="textTertiary" />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.one },
  row: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4 },
  main: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: Spacing.three - 4 },
  dim: { opacity: 0.6 },
  text: { flex: 1, minWidth: 0 },
  note: { paddingHorizontal: Spacing.one },
  // Under the name: past the 42 face and the gap beside it.
  refused: { paddingLeft: 42 + Spacing.three - 4 },
  all: { minHeight: 48, paddingHorizontal: Spacing.one },
});
