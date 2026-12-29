import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { TimeWheel } from '@/components/routines/time-wheel';
import { BaseSheet, GlassSurface, PressableScale, RowGroupRow, SwitchRow, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import type { BriefChoice } from '@/lib/alerts/alerts';
import { glow } from '@/lib/motion/glow';
import { clockFace, deviceHour12, spokenClock } from '@/lib/routines/day-words';

const words = (at: number) => spokenClock(clockFace(new Date(2000, 0, 1, Math.floor(at / 60), at % 60), deviceHour12()));

/** The morning brief's switch and the time it is sent, chosen on the wheel. */
export function MorningBriefSetting({ value, enabled, saving, save }: {
  value: BriefChoice;
  enabled: boolean;
  saving?: boolean;
  save: (next: BriefChoice) => void;
}) {
  const tokens = useTokens();
  const [picking, setPicking] = useState<number | null>(null);
  const at = picking ?? value.at;
  return (
    <>
      <SectionHead title="Each morning" />
      <GlassSurface radius={26} style={[styles.group, !enabled && styles.disabled]}>
        <SwitchRow title="Morning brief" body="What ran overnight, what waits for you, what is due today"
          value={value.on} disabled={!enabled || saving} muted={!enabled}
          onValueChange={(on) => save({ on, at: value.at })} style={styles.row} />
        <RowGroupRow title="Time" subtitle={words(value.at)} muted={!enabled}
          onPress={enabled && !saving ? () => setPicking(value.at) : undefined} style={[styles.row, styles.divider]} />
      </GlassSurface>
      <BaseSheet
        visible={picking !== null}
        title="Send it at"
        note="On this phone’s clock. If your PC is off then, it can still come up to 4 hours later."
        holdsDraft={picking !== null && picking !== value.at}
        onClose={() => setPicking(null)}
        footer={(
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Save"
            onPress={() => { setPicking(null); save({ on: value.on, at }); }}
            style={[styles.done, { backgroundColor: tokens.accent }]}>
            <Text color="inverse" style={styles.doneText}>Save</Text>
          </PressableScale>
        )}>
        <TimeWheel
          hour={Math.floor(at / 60)}
          minute={at % 60}
          keptMinute={value.at % 60}
          hour12={deviceHour12()}
          onChange={(next) => setPicking(next.hour * 60 + next.minute)}
        />
      </BaseSheet>
    </>
  );
}

const styles = StyleSheet.create({
  // The same light as the "Tell me when" group above it.
  group: { backgroundColor: '#0E0E14', ...glow('linear-gradient(160deg, rgba(139,124,255,0.17), rgba(139,124,255,0.05) 60%)'), borderTopWidth: 1, borderTopColor: '#534D79', paddingHorizontal: 18, paddingVertical: 5 },
  disabled: { backgroundColor: '#121118', ...glow('linear-gradient(160deg, rgba(139,124,255,0.08), rgba(139,124,255,0.02) 60%)') },
  row: { minHeight: 62, paddingVertical: 9, paddingHorizontal: 0 },
  divider: { borderTopWidth: 1, borderTopColor: '#FFFFFF10' },
  done: { height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
  doneText: { fontFamily: FontFamily.sansSemiBold, fontSize: 16, lineHeight: 20 },
});
