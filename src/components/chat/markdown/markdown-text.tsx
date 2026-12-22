import * as WebBrowser from 'expo-web-browser';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text as RNText, useWindowDimensions, View } from 'react-native';

import { Divider } from '@/components/ui';
import { FontFamily, Palette, Spacing } from '@/constants/tokens';

import { CodeBlock } from './code-block';
import { MarkdownImage } from './markdown-image';
import { markdownBlocksForDisplay, type MdBlock, type MdInline } from './parser';

export type MarkdownTextProps = {
  text: string;
  /** Base text color for body content. */
  color?: string;
  /** Skip markdown parse while tokens are still arriving. */
  streaming?: boolean;
  /** Render body and list text at caption scale instead of body scale. */
  compact?: boolean;
  /**
   * Cap on the OS font-size setting, as `Text` applies per variant
   * (ui/Text.tsx:62). Defaults to 1.4 under `compact` -- the same cap the
   * `caption` variant carries, because past ~1.4x small text stops fitting its
   * container and wraps mid-word. Body-scale markdown stays UNCAPPED by
   * default so large-text users get the size they asked for.
   */
  maxFontSizeMultiplier?: number;
};

function openLink(url: string) {
  // Model output is untrusted. A markdown link can spell `javascript:`,
  // `file:` or an Android `intent:` URL; handing that to the system browser is
  // a launch primitive we do not need. Only ordinary web links leave the app.
  if (!/^https?:\/\//i.test(url.trim())) return;
  void WebBrowser.openBrowserAsync(url.trim()).catch(() => undefined);
}

function spanStyle(span: MdInline) {
  return [
    span.bold ? styles.bold : null,
    span.italic ? styles.italic : null,
    span.strike ? styles.strike : null,
    span.code ? styles.inlineCode : null,
    span.link ? styles.link : null,
  ];
}

function InlineSpans({ spans, baseColor, maxFontSizeMultiplier }: { spans: MdInline[]; baseColor: string; maxFontSizeMultiplier?: number }) {
  return (
    <>
      {spans.map((span, index) => (
        <RNText
          key={index}
          maxFontSizeMultiplier={maxFontSizeMultiplier}
          style={[spanStyle(span), span.link || span.code ? null : { color: baseColor }]}
          onPress={span.link ? () => openLink(span.link!) : undefined}
          accessibilityRole={span.link ? 'link' : undefined}>
          {span.text}
        </RNText>
      ))}
    </>
  );
}

const HEADING_SIZES: Record<
  1 | 2 | 3 | 4,
  { fontSize: number; lineHeight: number; letterSpacing: number }
> = {
  1: { fontSize: 22, lineHeight: 28, letterSpacing: -0.4 },
  2: { fontSize: 19, lineHeight: 25, letterSpacing: -0.3 },
  3: { fontSize: 17, lineHeight: 23, letterSpacing: -0.2 },
  4: { fontSize: 16, lineHeight: 22, letterSpacing: -0.1 },
};

/**
 * A table scrolls sideways rather than squeezing its columns. Each column is as
 * wide as its longest cell, within limits, so rows line up without measuring.
 */
function TableView({ block, baseColor, maxFontSizeMultiplier }: { block: Extract<MdBlock, { type: 'table' }>; baseColor: string; maxFontSizeMultiplier?: number }) {
  const cap = maxFontSizeMultiplier ?? 1.4;
  const scale = Math.min(useWindowDimensions().fontScale, cap);
  const widths = block.header.map((_, column) => {
    const longest = Math.max(
      ...[block.header, ...block.rows].map((row) => row[column].reduce((length, span) => length + span.text.length, 0)),
    );
    // 9 a character, plus the cell's padding, grown with the reader's text size.
    return Math.ceil(Math.min(240, Math.max(56, longest * 9 + 2 * Spacing.two)) * scale);
  });
  const row = (cells: MdInline[][], key: number, header: boolean) => (
    <View key={key} style={[styles.tableRow, header ? styles.tableHeader : null]}>
      {cells.map((cell, column) => (
        <RNText
          key={column}
          maxFontSizeMultiplier={cap}
          style={[styles.tableCell, header ? styles.bold : null, { width: widths[column], textAlign: block.align[column], color: baseColor }]}>
          <InlineSpans spans={cell} baseColor={baseColor} maxFontSizeMultiplier={cap} />
        </RNText>
      ))}
    </View>
  );
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={styles.table}>
      <View>
        {row(block.header, -1, true)}
        {block.rows.map((cells, index) => row(cells, index, false))}
      </View>
    </ScrollView>
  );
}

function BlockView({ block, baseColor, compact, maxFontSizeMultiplier }: { block: MdBlock; baseColor: string; compact: boolean; maxFontSizeMultiplier?: number }) {
  switch (block.type) {
    case 'heading':
      return (
        <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.heading, HEADING_SIZES[block.level], { color: Palette.textPrimary }]}>
          <InlineSpans spans={block.spans} baseColor={Palette.textPrimary} maxFontSizeMultiplier={maxFontSizeMultiplier} />
        </RNText>
      );
    case 'code':
      return <CodeBlock code={block.code} language={block.language} />;
    case 'quote':
      return (
        <View style={[styles.quote, { borderLeftColor: Palette.accentMuted }]}>
          <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[compact ? styles.bodyCompact : styles.body, { color: Palette.textSecondary, fontStyle: 'italic' }]}>
            <InlineSpans spans={block.spans} baseColor={Palette.textSecondary} maxFontSizeMultiplier={maxFontSizeMultiplier} />
          </RNText>
        </View>
      );
    case 'list':
      return (
        <View style={styles.list}>
          {block.items.map((item, index) => (
            <View key={index} style={styles.listItem}>
              {block.ordered ? (
                <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[compact ? styles.listMarkerCompact : styles.listMarker, { color: Palette.textTertiary }]}>
                  {`${(block.start ?? 1) + index}.`}
                </RNText>
              ) : (
                // A drawn dot, not a glyph: '•' in Instrument Sans sets as a
                // small square. Centred on the first line's x-height.
                <View style={compact ? styles.listDotSlotCompact : styles.listDotSlot}>
                  <View style={[styles.listDot, { backgroundColor: Palette.textTertiary }]} />
                </View>
              )}
              <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[compact ? styles.bodyCompact : styles.body, styles.listText, { color: baseColor }]}>
                <InlineSpans spans={item} baseColor={baseColor} maxFontSizeMultiplier={maxFontSizeMultiplier} />
              </RNText>
            </View>
          ))}
        </View>
      );
    case 'hr':
      return <Divider style={styles.hr} />;
    case 'table':
      return <TableView block={block} baseColor={baseColor} maxFontSizeMultiplier={maxFontSizeMultiplier} />;
    case 'image':
      return <MarkdownImage src={block.src} alt={block.alt} />;
    case 'paragraph':
    default:
      return (
        <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[compact ? styles.bodyCompact : styles.body, { color: baseColor }]}>
          <InlineSpans spans={block.spans} baseColor={baseColor} maxFontSizeMultiplier={maxFontSizeMultiplier} />
        </RNText>
      );
  }
}

/** Themed markdown renderer for agent chat messages. */
export function MarkdownText({
  text,
  color = Palette.textPrimary,
  streaming = false,
  compact = false,
  maxFontSizeMultiplier,
}: MarkdownTextProps) {
  const blocks = useMemo(() => markdownBlocksForDisplay(text, streaming), [text, streaming]);
  // Compact rows replaced a `<Text variant="caption">`, which carried a 1.4 cap
  // (ui/Text.tsx:40). Without this the command bubble is uncapped and overflows
  // at large system font sizes. `undefined` at body scale is deliberate: RNText
  // keeps its default, exactly as before this prop existed.
  const fontCap = maxFontSizeMultiplier ?? (compact ? 1.4 : undefined);

  return (
    <View style={styles.root}>
      {blocks.map((block, index) => (
        <BlockView key={index} block={block} baseColor={color} compact={compact} maxFontSizeMultiplier={fontCap} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: Spacing.two,
  },
  body: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 16,
    lineHeight: 24,
  },
  bodyCompact: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 13,
    lineHeight: 18,
  },
  heading: {
    fontFamily: FontFamily.sansSemiBold,
    marginTop: Spacing.two + 2,
  },
  bold: {
    fontFamily: FontFamily.sansBold,
  },
  italic: {
    fontStyle: 'italic',
  },
  strike: {
    textDecorationLine: 'line-through',
  },
  inlineCode: {
    fontFamily: FontFamily.mono,
    fontSize: 13,
    backgroundColor: Palette.backgroundInset,
    color: Palette.textPrimary,
  },
  link: {
    color: Palette.accent,
    textDecorationLine: 'underline',
  },
  quote: {
    borderLeftWidth: 2,
    paddingLeft: Spacing.three - 4,
    paddingVertical: 2,
  },
  list: {
    gap: Spacing.one + 2,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  listMarker: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 15,
    lineHeight: 24,
    minWidth: 16,
    fontVariant: ['tabular-nums'],
  },
  listMarkerCompact: {
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 12,
    lineHeight: 18,
    minWidth: 14,
  },
  listDotSlot: {
    width: 16,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listDotSlotCompact: {
    width: 14,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  listText: {
    flex: 1,
  },
  hr: {
    marginVertical: Spacing.two,
  },
  table: {
    paddingBottom: Spacing.one,
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Palette.accentMuted,
  },
  tableHeader: {
    backgroundColor: Palette.backgroundInset,
  },
  tableCell: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one + 2,
  },
});
