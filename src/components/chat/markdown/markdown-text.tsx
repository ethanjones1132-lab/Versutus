import * as WebBrowser from 'expo-web-browser';
import { memo, useMemo } from 'react';
import { ScrollView, StyleSheet, Text as RNText, useWindowDimensions, View } from 'react-native';

import { Divider } from '@/components/ui';
import { FontFamily, Palette, Spacing } from '@/constants/tokens';
import { hexAlpha } from '@/lib/stage/composer-light';

import { CodeBlock } from './code-block';
import { MarkdownImage } from './markdown-image';
import { fadeTail, markdownBlocksForDisplay, parseMarkdown, splitLiveReply, type MdBlock, type MdInline } from './parser';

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
  /**
   * A Bot's reply, written straight on the backdrop: serif headings, larger
   * body, number tables as open rows and code to the screen's edges.
   */
  reply?: boolean;
  /** The Bot's light, for a reply's total line and code edge. */
  lit?: string;
  /** A reply still being written: draw its last words faint. */
  fade?: boolean;
};

/** The transcript's side padding, which a reply's code reaches across. */
export const REPLY_GUTTER = 20;

/** A figure as a table writes it: money, a count, a percentage, a short unit. */
const NUMBER_CELL = /^[~≈+\-−]*\s*(?:[$€£¥]\s*)?\d[\d,. ]*(?:%|°|[$€£¥]|\s?[A-Za-z]{1,4})?$/;

function cellText(cell: MdInline[]): string {
  return cell.map((span) => span.text).join('').trim();
}

/** Two columns, the second all figures: read as open rows, not a grid. */
function isNumberTable(block: Extract<MdBlock, { type: 'table' }>): boolean {
  return block.header.length === 2 && block.rows.length > 0 && block.rows.every((row) => NUMBER_CELL.test(cellText(row[1])));
}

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

function InlineSpans({ spans, baseColor, maxFontSizeMultiplier, reply }: { spans: MdInline[]; baseColor: string; maxFontSizeMultiplier?: number; reply?: boolean }) {
  return (
    <>
      {spans.map((span, index) => (
        <RNText
          key={index}
          maxFontSizeMultiplier={maxFontSizeMultiplier}
          style={[
            spanStyle(span),
            span.link || span.code ? null : { color: baseColor },
            reply && span.bold ? styles.replyStrong : null,
            span.alpha ? { color: hexAlpha(span.link ? Palette.accent : span.bold ? '#FFFFFF' : baseColor, span.alpha) } : null,
          ]}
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

/** A reply's body ink, a shade under the headings' white. */
const SAY_INK = '#E9EBF1';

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

/** A number table in a reply: one open row a line, the total drawn large. */
function OpenRows({ block, baseColor, lit, maxFontSizeMultiplier }: { block: Extract<MdBlock, { type: 'table' }>; baseColor: string; lit: string; maxFontSizeMultiplier?: number }) {
  const named = block.header.some((cell) => cellText(cell));
  return (
    <View style={styles.openTable}>
      {named ? (
        <View style={styles.openHead} accessible accessibilityLabel={block.header.map(cellText).join(', ')}>
          {block.header.map((cell, column) => (
            <RNText key={column} maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.openHeadText, column === 0 ? styles.openLabel : null]}>
              {cellText(cell)}
            </RNText>
          ))}
        </View>
      ) : null}
      {block.rows.map((cells, index) => {
        const total = index > 0 && index === block.rows.length - 1 && /^total\b/i.test(cellText(cells[0]));
        return (
          <View
            key={index}
            testID="open-row"
            accessible
            accessibilityLabel={cells.map(cellText).join(', ')}
            style={[styles.openRow, index === 0 ? styles.openRowFirst : null, total ? { borderTopWidth: 1.5, borderTopColor: hexAlpha(lit, 0.6) } : null]}>
            <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.openCell, styles.openLabel, total ? styles.replyBold : null, { color: baseColor }]}>
              <InlineSpans spans={cells[0]} baseColor={baseColor} maxFontSizeMultiplier={maxFontSizeMultiplier} />
            </RNText>
            <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.openCell, styles.openValue, total ? styles.openTotal : null, { color: baseColor }]}>
              {cellText(cells[1])}
            </RNText>
          </View>
        );
      })}
    </View>
  );
}

function Block({ block, baseColor, compact, maxFontSizeMultiplier, reply, lit }: { block: MdBlock; baseColor: string; compact: boolean; maxFontSizeMultiplier?: number; reply: boolean; lit: string }) {
  const plain = compact ? styles.bodyCompact : styles.body;
  const body = reply && !compact ? styles.bodyReply : plain;
  switch (block.type) {
    case 'heading':
      if (reply) {
        return (
          <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} accessibilityRole="header" style={[styles.replyHeading, block.level === 4 ? styles.replyHeadingSmall : null]}>
            <InlineSpans spans={block.spans} baseColor={Palette.textPrimary} maxFontSizeMultiplier={maxFontSizeMultiplier} />
          </RNText>
        );
      }
      return (
        <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[styles.heading, HEADING_SIZES[block.level], { color: Palette.textPrimary }]}>
          <InlineSpans spans={block.spans} baseColor={Palette.textPrimary} maxFontSizeMultiplier={maxFontSizeMultiplier} />
        </RNText>
      );
    case 'code':
      if (reply) return <CodeBlock code={block.code} language={block.language} bleed={REPLY_GUTTER} lit={lit} />;
      return <CodeBlock code={block.code} language={block.language} />;
    case 'quote':
      return (
        <View style={[styles.quote, { borderLeftColor: Palette.accentMuted }]}>
          <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[body, { color: Palette.textSecondary, fontStyle: 'italic' }]}>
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
              <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[body, styles.listText, { color: baseColor }]}>
                <InlineSpans spans={item} baseColor={baseColor} maxFontSizeMultiplier={maxFontSizeMultiplier} reply={reply} />
              </RNText>
            </View>
          ))}
        </View>
      );
    case 'hr':
      return <Divider style={styles.hr} />;
    case 'table':
      if (reply && isNumberTable(block)) {
        return <OpenRows block={block} baseColor={baseColor} lit={lit} maxFontSizeMultiplier={maxFontSizeMultiplier} />;
      }
      return <TableView block={block} baseColor={baseColor} maxFontSizeMultiplier={maxFontSizeMultiplier} />;
    case 'image':
      return <MarkdownImage src={block.src} alt={block.alt} />;
    case 'paragraph':
    default:
      return (
        <RNText maxFontSizeMultiplier={maxFontSizeMultiplier} style={[body, { color: baseColor }]}>
          <InlineSpans spans={block.spans} baseColor={baseColor} maxFontSizeMultiplier={maxFontSizeMultiplier} reply={reply} />
        </RNText>
      );
  }
}

type BlockProps = Parameters<typeof Block>[0] & { signature: string };

// A block that is already whole keeps what it drew while later words arrive.
const BlockView = memo(
  Block as (props: BlockProps) => ReturnType<typeof Block>,
  (was, now) =>
    was.signature === now.signature &&
    was.baseColor === now.baseColor &&
    was.compact === now.compact &&
    was.reply === now.reply &&
    was.lit === now.lit &&
    was.maxFontSizeMultiplier === now.maxFontSizeMultiplier,
);

/** The last block with its newest words faint. */
function faintEnd(block: MdBlock): MdBlock {
  if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'quote') {
    return { ...block, spans: fadeTail(block.spans) };
  }
  if (block.type === 'list' && block.items.length) {
    return { ...block, items: [...block.items.slice(0, -1), fadeTail(block.items[block.items.length - 1])] };
  }
  return block;
}

/** The blocks already whole, parsed again only when they grow. */
function useParsed(text: string) {
  return useMemo(() => (text ? parseMarkdown(text) : []), [text]);
}

/** Themed markdown renderer for agent chat messages. */
export const MarkdownText = memo(function MarkdownText({
  text,
  color,
  reply = false,
  lit = Palette.accent,
  streaming = false,
  compact = false,
  maxFontSizeMultiplier,
  fade = false,
}: MarkdownTextProps) {
  const live = reply && streaming ? splitLiveReply(text) : undefined;
  const wholeText = live?.whole ?? '';
  const paced = reply && streaming;
  const parsed = live ? parseMarkdown(live.tail) : [];
  const tail = fade ? parsed.map((block, at) => (at === parsed.length - 1 ? faintEnd(block) : block)) : parsed;
  const whole = useParsed(wholeText);
  const settled = useMemo(() => (paced ? [] : markdownBlocksForDisplay(text, streaming)), [paced, text, streaming]);
  const blocks = live ? [...whole, ...tail] : settled;
  // Compact rows replaced a `<Text variant="caption">`, which carried a 1.4 cap
  // (ui/Text.tsx:40). Without this the command bubble is uncapped and overflows
  // at large system font sizes. `undefined` at body scale is deliberate: RNText
  // keeps its default, exactly as before this prop existed.
  const fontCap = maxFontSizeMultiplier ?? (compact ? 1.4 : undefined);

  return (
    <View style={[styles.root, reply ? styles.replyRoot : null]}>
      {blocks.map((block, index) => (
        <BlockView key={index} signature={JSON.stringify(block)} block={block} baseColor={color ?? (reply ? SAY_INK : Palette.textPrimary)} compact={compact} maxFontSizeMultiplier={fontCap} reply={reply} lit={lit} />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  root: {
    gap: Spacing.two,
  },
  body: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 16,
    lineHeight: 24,
  },
  bodyReply: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 16.5,
    lineHeight: 25.5,
  },
  replyRoot: {
    gap: 13,
  },
  replyHeading: {
    fontFamily: FontFamily.serif,
    fontSize: 27,
    lineHeight: 30,
    letterSpacing: -0.27,
    color: Palette.textPrimary,
    marginBottom: -4,
  },
  replyHeadingSmall: {
    fontSize: 22,
    lineHeight: 26,
  },
  replyStrong: {
    fontFamily: FontFamily.sansSemiBold,
    color: '#FFFFFF',
  },
  replyBold: {
    fontFamily: FontFamily.sansSemiBold,
  },
  openTable: {
    marginVertical: 2,
  },
  openHead: {
    flexDirection: 'row',
    gap: Spacing.three,
  },
  openHeadText: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 13,
    lineHeight: 18,
    color: Palette.textTertiary,
  },
  openRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: Spacing.three,
    paddingVertical: 11,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.09)',
  },
  openRowFirst: {
    borderTopWidth: 0,
  },
  openCell: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 16,
    lineHeight: 22,
  },
  openLabel: {
    flex: 1,
  },
  openValue: {
    maxWidth: '60%',
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  openTotal: {
    fontFamily: FontFamily.serif,
    fontSize: 27,
    lineHeight: 30,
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
