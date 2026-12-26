import { StyleSheet, View } from 'react-native';
import { GlassSurface, PressableScale, SwitchRow, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import type { AlertSettings } from '@/lib/alerts/alerts';
import type { BotCrestTone } from '@/lib/bot-avatar';
import { cronRunVerdict, type CronRun } from '@/lib/gateway/cron';
import type { RoutineItem } from '@/lib/routines/routine-list';
import { routineStatusWord } from '@/lib/routines/status';
import { hexAlpha } from '@/lib/stage/composer-light';

export function FinishSwitch({ item, settings, tone, saving, error, save }: {
  item: RoutineItem;
  settings: AlertSettings | null;
  tone: BotCrestTone;
  saving?: boolean;
  error?: string;
  save: (key: string, on: boolean) => void;
}) {
  if (item.source !== 'backend' || !settings) return null;
  return (
    <GlassSurface radius={26} style={[styles.finish, { backgroundColor: hexAlpha(tone.from, 0.08), borderTopColor: hexAlpha(tone.from, 0.38) }]}>
      <SwitchRow title="Tell me when it finishes" body="Failures follow your notification settings"
        value={settings.finished.includes(item.key)} disabled={saving} accent={tone.from}
        onValueChange={on => save(item.key, on)} style={styles.switch} />
      {error ? <View accessibilityLiveRegion="polite"><Text color="secondary">{error}</Text></View> : null}
    </GlassSurface>
  );
}

export function isLastFailure(item: RoutineItem): boolean {
  const word = routineStatusWord(item.lastStatus);
  return item.source === 'backend' && (word === 'Last run failed' || word === 'Needs setup');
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
  const run = runs.find(row => cronRunVerdict(row).tone === 'failed' &&
    (row.startedAt === at || row.finishedAt === at || Date.parse(row.at ?? '') === at));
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
  failure: { backgroundColor: '#D6B76A1C', borderTopWidth: 1, borderTopColor: '#E2C37C59', paddingHorizontal: 18, paddingVertical: 15, marginTop: 34 },
  failureHit: { minHeight: 44, justifyContent: 'center' },
  failureTitle: { fontFamily: FontFamily.sansSemiBold, fontSize: 16, lineHeight: 21, color: '#ECD08F' },
  failureBody: { fontSize: 15, lineHeight: 21, marginTop: 2, color: '#ECEEF4' },
});
