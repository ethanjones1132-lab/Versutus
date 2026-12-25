import { useRef } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon } from '@/components/ui/Icon';
import { FontFamily } from '@/constants/tokens';
import { useShell } from '@/context/shell-provider';
import { useTokens } from '@/hooks/use-tokens';
import { hexAlpha } from '@/lib/stage/composer-light';
import { ansiPlainText } from '@/lib/terminal/ansi';
import { rowText, runStyle, type ScreenRun } from '@/lib/terminal/screen';
import { FootLight, GlassSheen, UnderPool } from './top-light';

export type Origin = { x: number; y: number; width: number; height: number };

export function previewRows(lines: ScreenRun[][]) {
  return lines.filter((row) => rowText(row).trim()).slice(-6);
}

export function connectionLine(name: string, connected: boolean) {
  return (connected ? 'On ' : 'Can’t reach ') + name;
}

/** The PC's own screen: dark glass lit from its foot, with the last lines on it. */
export function TerminalCard({
  onOpen,
  unavailable,
  tone,
}: {
  onOpen: (from: Origin) => void;
  unavailable?: string;
  tone?: { from: string; to: string };
}) {
  const ref = useRef<View>(null);
  const shell = useShell();
  const tokens = useTokens();
  const lit = tone?.from ?? tokens.accent;
  const deep = tone?.to ?? tokens.accentDeep;
  const lines = previewRows(
    shell.mode === 'pty' ? shell.screen.lines : shell.lines.slice(-50).map((l) => [{ t: ansiPlainText(l.text) }]),
  );
  const live = shell.phase === 'live' && !shell.endedNote;
  const note =
    unavailable ??
    shell.endedNote ??
    (live
      ? 'Connected'
      : shell.phase === 'waiting'
        ? 'Tap to return'
        : shell.phase === 'opening'
          ? 'Starting…'
          : shell.phase === 'failed'
            ? 'Tap to reconnect'
            : 'Tap to open a shell');
  if (unavailable) {
    return (
      <View accessible accessibilityLabel={`Terminal, ${note}`} style={[styles.glass, styles.shut]}>
        <Text style={styles.title}>Terminal</Text>
        <Text style={styles.note}>{note}</Text>
      </View>
    );
  }
  return (
    <View>
      <Pressable
        ref={ref}
        accessibilityRole="button"
        accessibilityLabel={`Terminal, ${note}`}
        onPress={() => ref.current?.measureInWindow((x, y, width, height) => onOpen({ x, y, width, height }))}
        style={({ pressed }) => [
          styles.glass,
          styles.screen,
          {
            boxShadow: `inset 0px 1.5px 0px rgba(255, 255, 255, 0.3), inset 0px 0px 0px 1px rgba(255, 255, 255, 0.08), inset 0px -1px 0px ${hexAlpha(lit, 0.55)}`,
            opacity: pressed ? 0.83 : 1,
          },
        ]}>
        <FootLight lit={deep} />
        <GlassSheen />
        <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={styles.lines}>
          {lines.map((line, i) => (
            <Text key={i} style={styles.line} numberOfLines={1} allowFontScaling={false}>
              {line.map((r, j) => (
                <Text key={j} style={runStyle(r, { fg: '#d7d3dc', bg: '#08070a' })}>
                  {r.t}
                </Text>
              ))}
            </Text>
          ))}
          {!lines.length && (
            <View style={styles.prompt}>
              <Text allowFontScaling={false} style={[styles.line, { color: lit }]}>
                ❯
              </Text>
              <View style={[styles.cursor, { backgroundColor: lit, boxShadow: `0px 0px 14px ${hexAlpha(lit, 0.8)}` }]} />
            </View>
          )}
        </View>
        <View style={styles.foot}>
          <Text style={styles.note}>{live ? '' : note}</Text>
          <Icon
            name={{ ios: 'arrow.up.left.and.arrow.down.right', android: 'open_in_full', web: 'open_in_full' }}
            size={18}
            color="textSecondary"
          />
        </View>
      </Pressable>
      <UnderPool lit={lit} deep={deep} />
    </View>
  );
}

const styles = StyleSheet.create({
  glass: { borderRadius: 30, backgroundColor: '#08070a', overflow: 'hidden' },
  screen: { minHeight: 216, paddingHorizontal: 20, paddingTop: 18, paddingBottom: 13 },
  shut: {
    paddingHorizontal: 20,
    paddingVertical: 18,
    gap: 3,
    boxShadow: 'inset 0px 1px 0px rgba(255, 255, 255, 0.2), inset 0px 0px 0px 1px rgba(255, 255, 255, 0.07)',
  },
  title: { fontFamily: FontFamily.sansSemiBold, fontSize: 16.5, lineHeight: 22, color: '#fff' },
  note: { flex: 1, fontFamily: FontFamily.sans, fontSize: 14, lineHeight: 19, color: '#b4bac6' },
  lines: { flexGrow: 1 },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  cursor: { width: 9, height: 18, borderRadius: 1 },
  foot: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 24 },
  line: {
    fontFamily: FontFamily.mono,
    fontSize: 13.5,
    lineHeight: 23.5,
    color: '#d7d3dc',
    // react-native-web clips one line with nowrap, which folds runs of spaces.
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'pre' } as object) : null),
  },
});
