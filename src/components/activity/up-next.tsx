import { useRef, useState } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { plainCause } from '@/lib/gateway/error-humanizer';
import { BlockHeading } from '@/components/activity/block-heading';
import { Face } from '@/components/activity/lit-shell';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useTokens } from '@/hooks/use-tokens';
import type { RoutineState } from '@/hooks/use-activity-day';
import { gapLine, type BackendBook } from '@/lib/activity/backends';
import { clockTime } from '@/lib/activity/day-spans';
import { routineIdentity, type RoutineEntry, type RoutineFeed } from '@/lib/gateway/activity-feed';
import { haptics } from '@/lib/haptics';
import { deviceHour12, scheduleLine } from '@/lib/routines/day-words';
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

/** Who runs it. Hermes runs a routine that names no Bot as its own first one, as Routines shows it. */
function runnerOf(routine: RoutineEntry, hermes: ReadonlySet<string>): string | undefined {
  return routine.botId ?? (hermes.has(routine.backendId) ? homeBotId(routine) : undefined);
}

/** The backends whose routines fall to Hermes's first Bot. */
export function hermesBackends(backends: readonly { id: string; adapterId?: string }[]): Set<string> {
  return new Set(backends.filter((backend) => backend.adapterId === 'hermes').map((backend) => backend.id));
}

/** The next routine due, and who it wakes. */
export function nextWake(
  routines: readonly RoutineEntry[],
  hermes: ReadonlySet<string>,
  now: number,
): { at: number; name: string; botId?: string } | undefined {
  const due = routines
    .filter((routine) => !routine.paused && !onTap(routine) && nextAt(routine) > now)
    .sort((a, b) => nextAt(a) - nextAt(b))[0];
  return due ? { at: nextAt(due), name: due.name, botId: runnerOf(due, hermes) } : undefined;
}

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
  const hermes = hermesBackends(backends);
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
        <Text variant="caption" color="tertiary">Routines could not be read.</Text>
      ) : null}
      {gap ? <Text variant="caption" color="tertiary">{gap}</Text> : null}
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
                <Face botId={runnerOf(routine, hermes)} mark={book.mark(routine.backendId)} size={44} />
                <View style={styles.text}>
                  <Text numberOfLines={2} style={styles.name}>{routine.name}</Text>
                  <Text color="secondary" numberOfLines={1} style={styles.sub}>{caption(routine, paused, now)}</Text>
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
        <Text style={[styles.text, styles.name]}>{allLabel}</Text>
        {total ? <Text variant="caption" color="tertiary">{String(total)}</Text> : null}
        <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={18} color="textTertiary" />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.one },
  row: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 14 },
  main: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 14 },
  dim: { opacity: 0.6 },
  text: { flex: 1, minWidth: 0 },
  name: { fontFamily: FontFamily.sans, fontSize: 16.5, lineHeight: 22 },
  sub: { fontSize: 14, lineHeight: 19 },
  // Under the name: past the 44 face and the gap beside it.
  refused: { paddingLeft: 44 + 14 },
  all: { minHeight: 52 },
});
