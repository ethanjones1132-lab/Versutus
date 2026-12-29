import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { BlockHeading } from '@/components/activity/block-heading';
import { Face } from '@/components/activity/lit-shell';
import { BackendFilterRow } from '@/components/ui/backend-filter-row';
import { PressableScale, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { clockTime, saidNothing } from '@/lib/activity/day-spans';
import { runIsInFlight } from '@/lib/activity/run-partition';
import { canTryAgain, longWait, RETRY_REFUSED_COPY, RUN_QUEUED_COPY } from '@/lib/activity/summary';
import { gapLine, UNTITLED_SESSION, untitledName, type BackendBook } from '@/lib/activity/backends';
import { type ActivityItem, type ActivityState } from '@/lib/gateway/activity-feed';
import type { ActivityRun } from '@/lib/gateway/runs';
import type { TurnMeta } from '@/lib/gateway/turns';
import { haptics } from '@/lib/haptics';
import { nameToWrap } from '@/lib/routines/day-words';
import { HOME_BOT } from '@/lib/routines/routine-list';

const FIRST = 5;
const MORE = 20;
const LIVE = ['starting', 'running', 'active', 'in_progress', 'waiting-approval'];
const FAILED = ['failed', 'error'];
const STOPPED = ['cancelled', 'canceled', 'stopped', 'interrupted'];

export type SessionTarget = { sessionId: string; backendId: string; botId?: string };

type Row = {
  key: string;
  title: string;
  botId?: string;
  backendId?: string;
  at: number;
  /** How long the work took, where both ends are known. */
  tookMs?: number;
  untitled?: boolean;
  end?: 'failed' | 'stopped' | 'unknown';
  metrics?: ActivityItem['metrics'];
  run?: ActivityRun;
  session?: SessionTarget;
};

const stamp = (value: string | undefined) => (value ? Date.parse(value) : NaN);

function endOf(status: string): Row['end'] {
  const word = status.toLowerCase();
  if (FAILED.includes(word)) return 'failed';
  if (STOPPED.includes(word)) return 'stopped';
  return word === 'unresolved' ? 'unknown' : undefined;
}

/** Settled app runs and the Gate's items, newest first, the same thing once. */
function earlierRows(runs: ActivityRun[], items: ActivityItem[], turns: TurnMeta[]): Row[] {
  // The Gate names a run `<backend>:run:<runId>` (gate/core/activity.mjs).
  const gateRunId = (item: ActivityItem) => {
    const prefix = `${item.backendId}:run:`;
    return item.id.startsWith(prefix) ? item.id.slice(prefix.length) : item.id;
  };
  const gateRuns = new Map(items.filter((item) => item.kind === 'run').map((item) => [gateRunId(item), item]));
  const rows: Row[] = [];
  for (const run of runs) {
    const twin = gateRuns.get(run.id);
    gateRuns.delete(run.id);
    if (runIsInFlight(run)) continue;
    rows.push({
      key: `run:${run.id}`,
      title: run.prompt.replace(/\s+/g, ' ').trim() || 'Run',
      botId: run.botId ?? twin?.botId,
      backendId: twin?.backendId,
      at: run.finishedAt ?? run.startedAt,
      tookMs: run.finishedAt === undefined ? undefined : run.finishedAt - run.startedAt,
      end: endOf(run.status),
      metrics: twin?.metrics,
      run,
    });
  }
  const answering = turns.filter((turn) => turn.status === 'running');
  for (const item of [...gateRuns.values(), ...items.filter((one) => one.kind === 'session' && !saidNothing(one))]) {
    const isRun = item.kind === 'run';
    if (isRun && !item.finishedAt && LIVE.includes(item.status.toLowerCase())) continue;
    if (!isRun && item.sessionId && answering.some((turn) => turn.sessionId === item.sessionId)) continue;
    const finished = isRun ? stamp(item.finishedAt) : stamp(item.lastActiveAt);
    rows.push({
      key: `${item.backendId}:${item.kind}:${item.id}`,
      title: item.title,
      untitled: !isRun && item.title === UNTITLED_SESSION,
      botId: item.botId,
      backendId: item.backendId,
      at: Number.isFinite(finished) ? finished : stamp(item.startedAt),
      tookMs: isRun ? finished - stamp(item.startedAt) : undefined,
      end: isRun ? endOf(item.status) : undefined,
      metrics: item.metrics,
      // A Gate archive run has no screen here to open.
      ...(!isRun && item.sessionId
        ? {
            session: {
              sessionId: item.sessionId,
              backendId: item.backendId,
              ...(item.botId ? { botId: item.botId } : {}),
            },
          }
        : {}),
    });
  }
  return rows.sort((a, b) => b.at - a.at);
}

const END_WORD = { failed: 'Failed', stopped: 'Stopped', unknown: 'Outcome unknown' } as const;

const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** The heading a row stands under. */
function dayName(at: number, now: number): string {
  const days = Math.round((dayOf(now) - dayOf(at)) / 86_400_000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : 'Earlier';
}

/** Its time, or before yesterday its day. */
function rowTime(at: number, now: number): string {
  if (!Number.isFinite(at)) return '';
  return dayName(at, now) === 'Earlier' ? new Date(at).toLocaleDateString([], { weekday: 'short' }) : clockTime(at);
}

const clock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

export function FinishedList({
  runs,
  activity,
  turns,
  now,
  connected,
  nameOf,
  book,
  hermes,
  onOpenRun,
  onOpenSession,
  gapsSaid,
}: {
  runs: ActivityRun[];
  activity: ActivityState;
  turns: TurnMeta[];
  now: number;
  connected: boolean;
  nameOf: (botId?: string) => string | undefined;
  book: BackendBook;
  /** Backends whose unnamed work is their first Bot's. */
  hermes: ReadonlySet<string>;
  onOpenRun: (runId: string) => void;
  onOpenSession: (target: SessionTarget) => void;
  /** The page already says what could not be read. */
  gapsSaid?: boolean;
}) {
  const { selectedBotId, openBot, sendChatInput } = useGateway();
  const [count, setCount] = useState(FIRST);
  const [filter, setFilter] = useState<string | undefined>();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [retrying, setRetrying] = useState<string | null>(null);
  // Set before any await, so a second tap is not a second send.
  const sending = useRef(false);
  const send = useRef(sendChatInput);
  useEffect(() => {
    send.current = sendChatInput;
  }, [sendChatInput]);

  const feed = activity.feed;
  const backends = feed?.backends ?? [];
  const expanded = count > FIRST;
  const filterable = expanded && backends.length > 1;
  const selected = filterable && backends.some((backend) => backend.id === filter) ? filter : undefined;
  const all = earlierRows(runs, feed?.items ?? [], turns);
  const rows = selected ? all.filter((row) => row.backendId === selected) : all;

  const tryAgain = async (run: ActivityRun) => {
    if (sending.current) return;
    sending.current = true;
    setRetrying(run.id);
    const note = (text: string) => setNotes((held) => ({ ...held, [run.id]: text }));
    note('');
    try {
      // A run starts on whichever Bot is open, so it has to be the run's own.
      if (run.botId && run.botId !== selectedBotId && !(await openBot(run.botId))) {
        note(`${nameOf(run.botId)} could not be opened, so nothing started.`);
        return;
      }
      const outcome = await send.current(`/run ${run.prompt.trim()}`);
      if (outcome !== 'complete') note(outcome === 'queued' ? RUN_QUEUED_COPY : RETRY_REFUSED_COPY);
    } catch {
      note(RETRY_REFUSED_COPY);
    } finally {
      sending.current = false;
      setRetrying(null);
    }
  };

  const gaps = gapsSaid ? undefined : gapLine(backends);
  const notices = gaps ? [{ key: 'gaps', text: gaps }] : [];
  if (feed?.truncated?.window) notices.push({ key: 'window', text: 'Showing the last 7 days.' });
  if (feed?.truncated?.items) notices.push({ key: 'items', text: 'Showing the newest 500 entries.' });
  if (activity.failed && activity.loaded) {
    notices.push({ key: 'stale', text: 'Could not refresh — showing the last read.' });
  }
  if (!connected && activity.updatedAt) {
    const older = activity.updatedAt < new Date(now).setHours(0, 0, 0, 0);
    notices.push({ key: 'updated', text: `Last updated ${clock(activity.updatedAt)}${older ? ' · Older than today' : ''}` });
  }
  if (!all.length && !notices.length) return null;

  return (
    <View style={styles.block}>
      {filterable ? (
        <BackendFilterRow
          filters={backends.map(({ id, label }) => ({ id, label: book.name(id) ?? label }))}
          selected={selected}
          onSelect={setFilter}
          accessibilityLabel="Filter activity by backend"
          oneLineInset={Spacing.four - 4}
        />
      ) : null}
      {rows.slice(0, count).map((row, index, shown) => {
        const { run, session } = row;
        const day = dayName(row.at, now);
        // Only its face and name: it still opens where it lives.
        const face = row.botId ?? (row.backendId && hermes.has(row.backendId) ? HOME_BOT : undefined);
        const who = nameOf(face) ?? book.name(row.backendId);
        // An untitled chat is called after who ran it, so that is not said twice.
        const title = row.untitled ? untitledName(who) : row.title;
        const turnsCount = row.metrics?.turns;
        const cost = row.metrics?.costUsd;
        const when = rowTime(row.at, now);
        const took = row.tookMs !== undefined && row.tookMs >= 30_000 ? longWait(row.tookMs) : undefined;
        // How it ended leads; otherwise who.
        const ending = row.end ? END_WORD[row.end] : undefined;
        const detail = [
          row.untitled ? undefined : who,
          took ? `${row.end === 'failed' || row.end === 'stopped' ? 'after' : 'took'} ${took}` : undefined,
          typeof turnsCount === 'number' ? `${turnsCount} ${turnsCount === 1 ? 'turn' : 'turns'}` : undefined,
          typeof cost === 'number' && cost >= 0.005 ? `$${cost.toFixed(2)}` : undefined,
        ]
          .filter(Boolean)
          .join(', ');
        const said = [ending, detail, when].filter(Boolean).join(', ');
        const open = run ? () => onOpenRun(run.id) : session ? () => onOpenSession(session) : undefined;
        const retry = run && canTryAgain(run) && (run.botId || !selectedBotId) ? run : undefined;
        return (
          <View key={row.key}>
            {index === 0 || dayName(shown[index - 1].at, now) !== day ? (
              <View style={index === 0 ? null : styles.later}><BlockHeading>{day}</BlockHeading></View>
            ) : null}
            <View testID="earlier-row">
              <Pressable
                disabled={!open}
                onPress={
                  open
                    ? () => {
                        void haptics.selection();
                        open();
                      }
                    : undefined
                }
                accessible
                accessibilityRole={open ? 'button' : undefined}
                accessibilityLabel={[title, said].filter(Boolean).join('. ')}
                style={styles.row}>
                <Face botId={face} mark={book.mark(row.backendId)} size={44} />
                <View style={styles.text}>
                  <Text numberOfLines={2} style={styles.title}>{nameToWrap(title)}</Text>
                  {ending || detail ? (
                    <Text color="secondary" numberOfLines={1} style={styles.sub}>
                      {ending ? (
                        <Text color={row.end === 'failed' ? 'statusDisconnected' : 'secondary'} style={styles.sub}>{ending}</Text>
                      ) : null}
                      {ending && detail ? `, ${detail}` : detail}
                    </Text>
                  ) : null}
                </View>
                {when ? <Text color="secondary" style={styles.time}>{when}</Text> : null}
              </Pressable>
            </View>
            {retry ? (
              <PressableScale
                onPress={() => void tryAgain(retry)}
                disabled={retrying !== null}
                accessibilityRole="button"
                accessibilityLabel="Try again"
                style={styles.pill}>
                <Text variant="callout">{retrying === retry.id ? 'Retrying…' : 'Try again'}</Text>
              </PressableScale>
            ) : null}
            {run && notes[run.id] ? (
              <Text variant="caption" color="tertiary">{notes[run.id]}</Text>
            ) : null}
          </View>
        );
      })}
      {rows.length > count ? (
        <PressableScale
          onPress={() => setCount((shown) => shown + MORE)}
          accessibilityRole="button"
          accessibilityLabel="Show more"
          style={styles.pill}>
          <Text variant="callout">Show more</Text>
        </PressableScale>
      ) : null}
      {notices.map((notice) => (
        <Text key={notice.key} variant="caption" color="tertiary">{notice.text}</Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.one },
  later: { marginTop: Spacing.three },
  row: { minHeight: 70, flexDirection: 'row', alignItems: 'center', gap: 14 },
  text: { flex: 1, minWidth: 0, gap: 1 },
  title: { fontFamily: FontFamily.sans, fontSize: 16.5, lineHeight: 22 },
  sub: { fontSize: 14, lineHeight: 19 },
  time: { fontSize: 14, lineHeight: 19 },
  pill: {
    alignSelf: 'flex-start',
    height: 44,
    borderRadius: 22,
    paddingHorizontal: Spacing.three,
    marginBottom: Spacing.one,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
});
