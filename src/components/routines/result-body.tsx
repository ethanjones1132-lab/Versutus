import { memo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { LiveGem } from '@/components/avatar/live-gem';
import { MarkdownText } from '@/components/chat/markdown/markdown-text';
import { litGround } from '@/components/material/ground';
import { StandingGem } from '@/components/material/standing-gem';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { backendName } from '@/lib/activity/backends';
import type { OwnStep } from '@/lib/routines/own-run';
import type { RoutineItem } from '@/lib/routines/routine-list';

const GEM = 84;
const AMBER = '#ECD08F';

/** “What Hermes said”, or the name this PC gives that backend. */
export function saidLabel(
  backendId: string | undefined,
  backends: readonly { id: string; label?: string }[] | undefined,
): string {
  const id = backendId && backendId !== 'gate' ? backendId : 'hermes';
  const found = backends?.find((backend) => backend.id === id);
  return `What ${backendName(found?.label, id)} said`;
}

/**
 * Whether this routine's own page offers “Start with a headline”, and its value.
 * Gate workflows are on unless turned off; a Bot's routine only when the Gate
 * declared the backend's answer as a boolean.
 */
export function routineHeadlineValue(
  item: Pick<RoutineItem, 'source' | 'headline' | 'asks'>,
): boolean | null {
  if (item.source === 'gate') return item.headline !== false;
  return typeof item.asks === 'boolean' ? item.asks : null;
}

export type EarlierResult = {
  id: string;
  title: string;
  when: string;
};

export type ResultFact = { label: string; value: string };

type ResultBodyProps = {
  title: string;
  /** The title is the routine's own name, not words from the answer. */
  named: boolean;
  botId: string;
  botName: string;
  metaName: string;
  metaLine: string;
  body: string;
  reason?: string;
  /** A run's own word that it could not do the job. */
  note?: string;
  /** Nothing to report is small and grey. */
  quiet?: boolean;
  /** The title is why it did not work. */
  amber?: boolean;
  /** The redacted host reason behind a failure. */
  raw?: string;
  rawLabel?: string;
  facts: readonly ResultFact[];
  earlier: readonly EarlierResult[];
  onEarlier: (id: string) => void;
  active: boolean;
  /** The folded rows. */
  children?: ReactNode;
};

/** The last word leans, where it is a plain word with others before it. */
function leaning(title: string): [string, string] {
  const at = title.lastIndexOf(' ');
  const last = title.slice(at + 1);
  return at > 0 && /^\p{L}[\p{L}’'-]*[.!?]?$/u.test(last) ? [title.slice(0, at + 1), last] : [title, ''];
}

const titleSize = (length: number) =>
  length <= 34 ? { fontSize: 46, lineHeight: 48 } : length <= 58 ? { fontSize: 38, lineHeight: 41 } : { fontSize: 31, lineHeight: 35 };

/** Who did it and when, beside their stone on its lit floor. */
export function ResultHead({
  botId,
  botName,
  name,
  line,
  mood,
  active,
}: {
  botId: string;
  botName: string;
  name: string;
  line: string;
  mood?: 'idle' | 'thinking';
  active: boolean;
}) {
  return (
    <View style={styles.head}>
      <StandingGem botId={botId} name={botName} size={GEM} pool={0.8} mirror={0.3}>
        <LiveGem botId={botId} name={botName} size={GEM} active={active} mood={mood} />
      </StandingGem>
      <View style={styles.headCopy}>
        <Text numberOfLines={3} style={styles.metaName}>{name}</Text>
        {line ? <Text color="secondary" style={styles.metaLine}>{line}</Text> : null}
      </View>
    </View>
  );
}

/** A quiet row that opens in place. */
export function Fold({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  const tokens = useTokens();
  const [open, setOpen] = useState(false);
  return (
    <View style={[styles.fold, { borderTopColor: tokens.border }]}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={note ? `${label}, ${note}` : label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((was) => !was)}
        style={styles.foldRow}>
        <Text style={styles.foldLabel}>{label}</Text>
        {note ? <Text color="secondary" style={styles.foldNote}>{note}</Text> : null}
        <View style={open ? styles.turned : null}>
          <Icon name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} size={22} color="textSecondary" />
        </View>
      </PressableScale>
      {open ? <View style={styles.foldBody}>{children}</View> : null}
    </View>
  );
}

/** What a Bot did on the way, a line each: its own words bright, a tool by its name. */
export function OwnSteps({ steps }: { steps: readonly OwnStep[] }) {
  return (
    <View style={styles.steps}>
      {steps.map((step) =>
        step.tool ? (
          <View key={step.id} style={styles.tool}>
            <Icon name={{ ios: 'terminal', android: 'terminal', web: 'terminal' }} size={16} color="textTertiary" />
            <Text color="secondary" numberOfLines={1} style={styles.toolName}>{step.tool}</Text>
          </View>
        ) : (
          <Text key={step.id} style={styles.words}>{step.text}</Text>
        ),
      )}
    </View>
  );
}

function EarlierRow({ row, first, onOpen }: { row: EarlierResult; first: boolean; onOpen: (id: string) => void }) {
  const tokens = useTokens();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={`${row.title}. ${row.when}`}
      onPress={() => onOpen(row.id)}
      style={[styles.earlier, first ? styles.first : { borderTopColor: tokens.border }]}>
      <Text numberOfLines={2} style={styles.earlierTitle}>{row.title}</Text>
      <Text numberOfLines={1} color="secondary" style={styles.when}>{row.when}</Text>
    </PressableScale>
  );
}

/** A finished result: who, the answer in one line, the rest of it, and what stands behind it. */
export const ResultBody = memo(function ResultBody({
  title,
  named,
  botId,
  botName,
  metaName,
  metaLine,
  body,
  reason,
  note,
  quiet = false,
  amber = false,
  raw,
  rawLabel = 'What Hermes said',
  facts,
  earlier,
  onEarlier,
  active,
  children,
}: ResultBodyProps) {
  const tokens = useTokens();
  const { tone } = useBotCrest(botId, botName);
  const [start, last] = named || amber ? [title, ''] : leaning(title);
  const shade = amber ? { color: AMBER } : quiet ? { color: tokens.textSecondary } : undefined;
  return (
    <View>
      <ResultHead botId={botId} botName={botName} name={metaName} line={metaLine} active={active} />
      <View accessible accessibilityRole="header">
        <Text style={[styles.title, titleSize(title.length), shade]}>
          {start}
          {last ? <Text style={[styles.lean, titleSize(title.length), shade]}>{last}</Text> : null}
        </Text>
      </View>
      {reason ? <Text style={styles.reason}>{reason}</Text> : null}
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {body ? <View style={styles.body}><MarkdownText text={body} /></View> : null}
      {raw ? (
        <View style={[styles.said, { borderTopColor: tokens.border }]}>
          <Text color="secondary" style={styles.saidLabel}>{rawLabel}</Text>
          <Text selectable style={styles.saidRaw}>{raw}</Text>
        </View>
      ) : null}
      {facts.length > 0 ? (
        <View style={[styles.facts, litGround(tone, 0.55)]}>
          {facts.map((fact, index) => (
            <View
              key={fact.label}
              accessible
              accessibilityLabel={`${fact.label}, ${fact.value}`}
              style={[styles.fact, index === 0 ? styles.first : { borderTopColor: tokens.border }]}>
              <Text color="secondary" style={styles.factLabel}>{fact.label}</Text>
              <Text style={styles.factValue}>{fact.value}</Text>
            </View>
          ))}
        </View>
      ) : null}
      {children ? <View style={styles.folds}>{children}</View> : null}
      {earlier.length > 0 ? (
        <View>
          <View accessible accessibilityRole="header">
            <Text style={styles.earlierHead}>Earlier</Text>
          </View>
          {earlier.map((row, index) => (
            <EarlierRow key={row.id} row={row} first={index === 0} onOpen={onEarlier} />
          ))}
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  // The stone stands a little in from the edge, so its light has room.
  head: { flexDirection: 'row', alignItems: 'center', gap: 24, paddingLeft: 6, paddingTop: 14, marginBottom: 44 },
  headCopy: { flex: 1, minWidth: 0, gap: 3 },
  metaName: { fontFamily: FontFamily.sansSemiBold, fontSize: 16.5, lineHeight: 23 },
  metaLine: { fontSize: 14.5, lineHeight: 20 },
  title: { fontFamily: FontFamily.serif, letterSpacing: -0.5 },
  lean: { fontFamily: FontFamily.serifItalic, letterSpacing: -0.5 },
  reason: { fontSize: 16, lineHeight: 24, marginTop: 14, color: AMBER },
  note: { fontSize: 15, lineHeight: 22, marginTop: 10, color: AMBER },
  body: { marginTop: 18 },
  said: { marginTop: 24, borderTopWidth: 1, paddingTop: 14, gap: 7 },
  saidLabel: { fontSize: 14.5, lineHeight: 20 },
  saidRaw: { fontFamily: FontFamily.mono, fontSize: 13.5, lineHeight: 20 },
  facts: { marginTop: 26, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 6 },
  fact: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 16, borderTopWidth: 1 },
  factLabel: { flex: 1, fontSize: 15.5, lineHeight: 21 },
  factValue: { flexShrink: 1, fontFamily: FontFamily.sansSemiBold, fontSize: 15.5, lineHeight: 21, textAlign: 'right' },
  folds: { marginTop: 26 },
  fold: { borderTopWidth: 1 },
  foldRow: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10 },
  foldLabel: { flex: 1, fontFamily: FontFamily.sans, fontSize: 16.5, lineHeight: 22 },
  foldNote: { fontSize: 14.5, lineHeight: 20 },
  foldBody: { paddingBottom: 22 },
  turned: { transform: [{ rotate: '90deg' }] },
  steps: { gap: 12 },
  words: { fontSize: 15.5, lineHeight: 23 },
  tool: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  toolName: { flex: 1, fontFamily: FontFamily.mono, fontSize: 13.5, lineHeight: 19 },
  earlierHead: { fontFamily: FontFamily.serif, fontSize: 27, lineHeight: 32, marginTop: 30, marginBottom: 8 },
  earlier: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 12, borderTopWidth: 1 },
  first: { borderTopWidth: 0 },
  earlierTitle: { flex: 1, fontFamily: FontFamily.sans, fontSize: 16.5, lineHeight: 22 },
  when: { fontSize: 14, lineHeight: 18 },
});
