import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { Text } from '@/components/ui';
import { PlanGlass } from '@/components/usage/plan-glass';
import { UsageMark } from '@/components/usage/usage-mark';
import { FontFamily } from '@/constants/tokens';
import { signInCommand, signInNote } from '@/lib/usage/plan-look';
import type { UsagePlan } from '@/lib/usage/types';

/**
 * A plan that is signed out. Open in Terminal copies the command and opens
 * Tools' terminal. That terminal has no way to arrive with a line typed and
 * not run, so the command is on the clipboard for the person to paste.
 */
export function SignedOut({
  plan,
  pcName,
  now,
  onClose,
  onOpenTerminal,
  part = 'all',
}: {
  plan: UsagePlan;
  pcName: string;
  now: Date;
  onClose?: () => void;
  onOpenTerminal?: (command: string) => void;
  /** `body` is the glass and the command. `dock` is the two buttons. */
  part?: 'all' | 'body' | 'dock';
}) {
  const command = signInCommand(plan.id);
  const [copied, setCopied] = useState('');
  const copy = () => {
    void Clipboard.setStringAsync(command).then(() => setCopied('Copied'));
  };
  if (part === 'dock') {
    return (
      <View style={[styles.dock, styles.dockBar]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Not now" onPress={onClose} style={[styles.wide, styles.ghost]}>
          <Text style={styles.ghostLabel}>Not now</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open in Terminal"
          onPress={() => onOpenTerminal?.(command)}
          style={[styles.wide, styles.light]}>
          <UsageMark name="term" size={18} color="#15131f" />
          <Text style={styles.lightLabel}>Open in Terminal</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View>
      <View style={styles.hero}>
        <View style={styles.copy}>
          <Text style={styles.title}>{`Signed out on ${pcName || 'your PC'}`}</Text>
          <Text color="secondary" style={styles.note}>
            {`Sign in there once and its limits show up here.`}
          </Text>
        </View>
        <PlanGlass plan={plan} now={now} size="hero" />
      </View>
      <Text style={styles.section}>Sign in on your PC</Text>
      <View style={styles.code}>
        <Text style={styles.command}>{command}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : 'Copy the command'}
          onPress={copy}
          style={styles.copyHit}>
          <UsageMark name="copy" size={18} color="rgba(244, 241, 234, 0.7)" />
        </Pressable>
      </View>
      <Text color="secondary" style={styles.explain}>{signInNote(plan.id, pcName)}</Text>
      {part === 'all' ? (
      <View style={styles.dock}>
        <Pressable accessibilityRole="button" accessibilityLabel="Not now" onPress={onClose} style={[styles.wide, styles.ghost]}>
          <Text style={styles.ghostLabel}>Not now</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open in Terminal"
          onPress={() => onOpenTerminal?.(command)}
          style={[styles.wide, styles.light]}>
          <UsageMark name="term" size={18} color="#15131f" />
          <Text style={styles.lightLabel}>Open in Terminal</Text>
        </Pressable>
      </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 26, marginTop: 14 },
  copy: { flex: 1 },
  title: { flexGrow: 1, fontFamily: FontFamily.serif, fontSize: 34, lineHeight: 36 },
  note: { flexGrow: 1, fontSize: 16, lineHeight: 23, marginTop: 13 },
  section: { marginTop: 22, fontSize: 22, lineHeight: 28, fontFamily: FontFamily.serif },
  code: {
    marginTop: 16,
    borderRadius: 18,
    backgroundColor: 'rgba(0,0,0,0.34)',
    paddingVertical: 16,
    paddingHorizontal: 17,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  command: { flexGrow: 1, fontFamily: FontFamily.mono, fontSize: 15, lineHeight: 22, flex: 1 },
  copyHit: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  explain: { fontSize: 15, lineHeight: 22, marginTop: 14 },
  dock: { flexDirection: 'row', gap: 10, marginTop: 22 },
  dockBar: { marginTop: 0, paddingHorizontal: 20, paddingBottom: 16 },
  wide: { height: 56, borderRadius: 28, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9 },
  ghost: { width: 128, backgroundColor: 'rgba(255,255,255,0.085)' },
  light: { flex: 1, backgroundColor: '#ECEAF6' },
  ghostLabel: { fontWeight: '600', fontSize: 16 },
  lightLabel: { fontWeight: '600', fontSize: 16, color: '#15131f' },
});
