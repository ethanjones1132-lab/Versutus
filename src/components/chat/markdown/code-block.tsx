import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text as RNText, View } from 'react-native';

import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Radius, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { haptics } from '@/lib/haptics';
import { hexAlpha } from '@/lib/stage/composer-light';

export type CodeBlockProps = {
  code: string;
  language?: string;
  /**
   * In a reply, how far the block reaches past its column on each side: the
   * screen's padding, so it runs edge to edge.
   */
  bleed?: number;
  /** The Bot's light on the top edge of an edge-to-edge block. */
  lit?: string;
};

const LANGUAGES: Record<string, string> = {
  bash: 'Shell', c: 'C', cpp: 'C++', cs: 'C#', css: 'CSS', diff: 'Diff', go: 'Go', html: 'HTML',
  java: 'Java', js: 'JavaScript', javascript: 'JavaScript', json: 'JSON', jsx: 'JavaScript',
  kotlin: 'Kotlin', md: 'Markdown', powershell: 'PowerShell', ps1: 'PowerShell', py: 'Python',
  python: 'Python', rs: 'Rust', rust: 'Rust', sh: 'Shell', shell: 'Shell', sql: 'SQL',
  swift: 'Swift', toml: 'TOML', ts: 'TypeScript', tsx: 'TypeScript', typescript: 'TypeScript',
  xml: 'XML', yaml: 'YAML', yml: 'YAML',
};

/** Fenced code block: mono, horizontally scrollable, with a copy action. */
export function CodeBlock({ code, language, bleed, lit }: CodeBlockProps) {
  const edge = bleed !== undefined;
  const tokens = useTokens();
  const [copied, setCopied] = useState(false);

  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    },
    [],
  );

  const handleCopy = async () => {
    try {
      await Clipboard.setStringAsync(code);
    } catch {
      return;
    }
    await haptics.success();
    setCopied(true);
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => setCopied(false), 1600);
  };

  return (
    <View
      style={
        edge
          ? [styles.edge, { marginHorizontal: -bleed, borderTopColor: hexAlpha(lit ?? tokens.accent, 0.3) }]
          : [styles.block, { backgroundColor: tokens.backgroundInset, borderColor: tokens.borderSubtle }]
      }>
      <View
        style={
          edge
            ? [styles.edgeHeader, { paddingLeft: bleed, paddingRight: bleed - 10 }]
            : [styles.header, { borderBottomColor: tokens.borderSubtle }]
        }>
        <Text
          variant={edge ? 'caption' : 'micro'}
          color={edge ? 'secondary' : 'tertiary'}
          style={edge ? styles.edgeLabel : styles.language}>
          {edge ? (language ? LANGUAGES[language.toLowerCase()] ?? language : 'Code') : language ?? 'code'}
        </Text>
        <PressableScale
          onPress={() => void handleCopy()}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={copied ? 'Copied' : 'Copy code'}
          accessibilityState={{ busy: copied }}
          style={[styles.copyButton, edge && styles.edgeCopy]}>
          <Icon
            name={
              copied
                ? { ios: 'checkmark', android: 'check', web: 'check' }
                : { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' }
            }
            size={edge ? 17 : 12}
            color={copied ? 'statusConnected' : 'textTertiary'}
          />
          <Text
            variant={edge ? 'caption' : 'micro'}
            color={copied ? 'statusConnected' : edge ? 'secondary' : 'tertiary'}
            style={edge ? styles.edgeLabel : undefined}>
            {copied ? 'Copied' : 'Copy'}
          </Text>
        </PressableScale>
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={edge ? undefined : styles.scroll}
        contentContainerStyle={edge ? { paddingHorizontal: bleed, paddingBottom: 14 } : undefined}>
        <RNText style={[styles.code, edge ? styles.edgeCode : { color: tokens.textSecondary }]} selectable>
          {code}
        </RNText>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  edge: {
    marginVertical: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  edgeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
  },
  edgeLabel: { fontSize: 14 },
  edgeCopy: { minHeight: 44, paddingHorizontal: 10, gap: 7 },
  edgeCode: { fontSize: 14, lineHeight: 22.7, color: '#D5DAE4' },
  block: {
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  language: {
    textTransform: 'uppercase',
  },
  copyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingVertical: 2,
    paddingHorizontal: Spacing.one,
  },
  scroll: {
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.two,
  },
  code: {
    fontFamily: FontFamily.mono,
    fontSize: 12,
    lineHeight: 17,
  },
});
