import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Palette, Radius, Spacing } from '@/constants/tokens';
import { hexAlpha } from '@/lib/stage/composer-light';

/** What a chat says when Grok Build or Antigravity is signed out on the PC. */
export function SignedOutDock({
  label,
  command,
  onTryAgain,
}: {
  label: string;
  command: string;
  onTryAgain: () => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <View style={styles.dock}>
      <Text style={styles.title}>{`${label} is signed out`}</Text>
      <Text color="secondary" style={styles.body}>
        Sign in on your PC. Your message is kept, and goes when you tap Try again.
      </Text>
      <View style={styles.commandBox}>
        <Text style={styles.command} numberOfLines={2}>{command}</Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : `Copy ${command}`}
          onPress={() => {
            void Clipboard.setStringAsync(command).then(() => setCopied(true)).catch(() => undefined);
          }}
          style={styles.copy}>
          <Icon name={{ ios: 'doc.on.doc', android: 'content-copy', web: 'content-copy' }} size={17} color="secondary" />
        </PressableScale>
      </View>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Try again"
        onPress={onTryAgain}
        style={styles.tryAgain}>
        <Text style={styles.tryText}>Try again</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    borderRadius: Radius.xxl,
    padding: Spacing.four,
    backgroundColor: Palette.backgroundRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: hexAlpha(Palette.textPrimary, 0.12),
    gap: 10,
  },
  title: { fontFamily: FontFamily.serif, fontSize: 26, lineHeight: 30 },
  body: { fontSize: 14.5, lineHeight: 20 },
  commandBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: hexAlpha(Palette.textPrimary, 0.06),
    borderRadius: Radius.md,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  command: { flex: 1, fontFamily: FontFamily.mono, fontSize: 13.5, lineHeight: 19 },
  copy: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  tryAgain: {
    minHeight: 50,
    borderRadius: 25,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.textPrimary,
  },
  tryText: { fontSize: 15.5, lineHeight: 21, fontFamily: FontFamily.sansSemiBold, color: '#111116' },
});
