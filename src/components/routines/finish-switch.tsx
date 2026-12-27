import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { GlassSurface, PressableScale, SwitchRow, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import type { AlertSettings } from '@/lib/alerts/alerts';
import type { BotCrestTone } from '@/lib/bot-avatar';
import { cronRunVerdict, type CronRun } from '@/lib/gateway/cron';
import type { RoutineItem } from '@/lib/routines/routine-list';
import { routineStatusWord } from '@/lib/routines/status';
import { hexAlpha } from '@/lib/stage/composer-light';

/** A routine's switches on one card of its Bot's glass. */
export function FinishSwitch({ item, settings, tone, saving, error, save, above }: {
  item: RoutineItem;
  settings: AlertSettings | null;
  tone: BotCrestTone;
  saving?: boolean;
  error?: string;
  save: (key: string, on: boolean) => void;
  /** Another switch for this routine, over the finish one. */
  above?: ReactNode;
}) {
  const finish = item.source === 'backend' ? settings : null;
  if (!finish && !above) return null;
  return (
    <GlassSurface radius={26} style={[styles.finish, { backgroundColor: hexAlpha(tone.from, 0.08), borderTopColor: hexAlpha(tone.from, 0.38) }]}>
      {above}
      {above && finish ? <View style={styles.rule} /> : null}
      {finish ? <SwitchRow title="Tell me when it finishes" body="Failures follow your notification settings"
        value={finish.finished.includes(item.key)} disabled={saving} accent={tone.from}
        onValueChange={on => save(item.key, on)} style={styles.switch} /> : null}
      {finish && error ? <View accessibilityLiveRegion="polite"><Text color="secondary">{error}</Text></View> : null}
    </GlassSurface>
  );
}

export function isLastFailure(item: RoutineItem): boolean {
  const word = routineStatusWord(item.lastStatus);
  return item.source === 'backend' && (word === 'Last run failed' || word === 'Needs setup');
}

const STAMP_GAP_MS = 10 * 60_000;

/** The run behind a failure. Hermes ends a run first and stamps its routine a
 * little later, so the times are close and never equal. */
function failedRunAt(runs: readonly CronRun[], at: number): CronRun | undefined {
  let last: { run: CronRun; end: number } | undefined;
  for (const run of runs) {
    const started = run.startedAt ?? Date.parse(run.at ?? '');
    const end = run.finishedAt ?? started;
    if (started <= at && (!last || end > last.end)) last = { run, end };
  }
  return last && at - last.end <= STAMP_GAP_MS && cronRunVerdict(last.run).tone === 'failed' ? last.run : undefined;
}

export function RoutineFailure({ item, runs, now, onOpen }: {
  item: RoutineItem;
  runs: readonly CronRun[];
  now: number;
  onOpen: (id: string) => void;
}) {
  if (!isLastFailure(item)) return null;
  const at = Date.parse(item.lastRunAt ?? '');
  const date = new Date(at);
  const today = new Date(now);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = date.toDateString() === today.toDateString() ? 'today'
    : date.toDateString() === yesterday.toDateString() ? 'yesterday'
      : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const title = Number.isFinite(at) ? `Failed ${day} at ${time}` : 'Failed last time';
  const run = failedRunAt(runs, at);
  const words = <Text style={styles.failureTitle}>{title}</Text>;
  return (
    <GlassSurface radius={22} style={styles.failure}>
      {run ? (
        <PressableScale accessibilityRole="button" accessibilityLabel={`${title}. Tap to see what it said.`}
          accessibilityState={{ disabled: false }} onPress={() => onOpen(run.id)} style={styles.failureHit}>
          {words}
          <Text style={styles.failureBody}>Tap to see what it said.</Text>
        </PressableScale>
      ) : words}
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  finish: { paddingHorizontal: 18, paddingVertical: 5, borderTopWidth: 1, marginTop: 12 },
  switch: { minHeight: 62 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(245, 247, 250, 0.12)' },
  failure: { backgroundColor: '#D6B76A1C', borderTopWidth: 1, borderTopColor: '#E2C37C59', paddingHorizontal: 18, paddingVertical: 15, marginTop: 34 },
  failureHit: { minHeight: 44, justifyContent: 'center' },
  failureTitle: { fontFamily: FontFamily.sansSemiBold, fontSize: 16, lineHeight: 21, color: '#ECD08F' },
  failureBody: { fontSize: 15, lineHeight: 21, marginTop: 2, color: '#ECEEF4' },
});
