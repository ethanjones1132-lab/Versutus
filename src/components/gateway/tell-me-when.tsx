import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { ConfirmSheet, GlassSurface, RowGroupRow, SwitchRow, Text } from '@/components/ui';
import { MorningBriefSetting } from '@/components/gateway/morning-brief-setting';
import { SectionHead } from '@/components/tools/section-head';
import { glow } from '@/lib/motion/glow';
import type { AlertSettings, NoticeSwitches } from '@/lib/alerts/alerts';

const ROWS: { key: keyof NoticeSwitches; title: string; body?: string }[] = [
  { key: 'hermes', title: 'Hermes stops or comes back' },
  { key: 'failed', title: 'A routine fails', body: 'Once, not every time it fails again' },
  { key: 'missed', title: 'A routine misses its time', body: 'After 30 minutes' },
];

export function TellMeWhen({ settings, enabled, canManage, pcName, saving, error, save, openRoutines }: {
  settings: AlertSettings;
  enabled: boolean;
  canManage: boolean;
  pcName: string;
  saving?: boolean;
  error?: string;
  save: (next: Partial<AlertSettings>) => void;
  openRoutines: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const count = settings.finished.length;
  const finishLine = count === 0 ? 'None are on.' : count === 1 ? '1 is on.' : `${count} are on.`;
  const startTitle = 'Start Hermes again by itself';
  const startBody = 'Up to 3 tries an hour, then it tells you';
  return (
    <View>
      <SectionHead title="Tell me when" />
      <GlassSurface radius={26} style={[styles.group, !enabled && styles.disabled]}>
        {ROWS.map((row, index) => (
          <SwitchRow key={row.key} title={row.title} body={row.body}
            value={settings[row.key]} disabled={!enabled || saving} muted={!enabled}
            onValueChange={value => save({ [row.key]: value })}
            style={[styles.row, index > 0 && styles.divider]} />
        ))}
        <RowGroupRow title="A routine finishes" subtitle={`Chosen on each routine. ${finishLine}`}
          subtitleLines={2} onPress={enabled ? openRoutines : undefined}
          muted={!enabled} style={[styles.row, styles.divider, styles.link]} />
      </GlassSurface>
      {!enabled ? <Text color="secondary" style={styles.note}>Turn on push notifications to hear these.</Text> : null}
      {settings.brief ? (
        <MorningBriefSetting value={settings.brief} enabled={enabled} saving={saving}
          save={brief => save({ brief })} />
      ) : null}
      <SectionHead title={`On ${pcName}`} />
      <GlassSurface radius={26} style={styles.group}>
        {canManage ? (
          <SwitchRow title={startTitle} body={startBody} value={settings.autoStart} disabled={saving}
            onValueChange={on => on ? setConfirm(true) : save({ autoStart: false })} style={styles.row} />
        ) : (
          <RowGroupRow title={startTitle} subtitle={`${settings.autoStart ? 'On' : 'Off'}. ${startBody}`} subtitleLines={2} style={styles.link} />
        )}
      </GlassSurface>
      {error ? <View accessibilityLiveRegion="polite"><Text color="secondary" style={styles.note}>{error}</Text></View> : null}
      <ConfirmSheet visible={confirm} title="Start Hermes again by itself?"
        message="Its routines run once it is back, and they use your plans. It also starts after you stop it yourself."
        confirmLabel="Turn on" cancelLabel="Not now" danger={false}
        onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); if (canManage) save({ autoStart: true }); }} />
    </View>
  );
}

const styles = StyleSheet.create({
  group: { backgroundColor: '#0E0E14', ...glow('linear-gradient(160deg, rgba(139,124,255,0.17), rgba(139,124,255,0.05) 60%)'), borderTopWidth: 1, borderTopColor: '#534D79', paddingHorizontal: 18, paddingVertical: 5 },
  disabled: { backgroundColor: '#121118', ...glow('linear-gradient(160deg, rgba(139,124,255,0.08), rgba(139,124,255,0.02) 60%)') },
  row: { minHeight: 62, paddingVertical: 9 },
  divider: { borderTopWidth: 1, borderTopColor: '#FFFFFF10' },
  link: { paddingHorizontal: 0 },
  note: { fontSize: 14, lineHeight: 19, marginTop: 8 },
});
