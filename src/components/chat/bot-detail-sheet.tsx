import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BotDetailTop } from '@/components/bots/bot-detail-top';
import { FactRow } from '@/components/bots/fact-row';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { BotApprovalPolicyRow } from '@/components/chat/bot-approval-policy';
import { BotMemoryPane } from '@/components/chat/bot-memory-pane';
import { BaseSheet, Button, Icon, ListRow, PressableScale, Skeleton, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { haptics } from '@/lib/haptics';
import { describeBotDetail } from '@/lib/gateway/bot-detail';
import {
  botProfileFeatures,
  botRuntimeWritable,
  botSoulCopy,
  EMPTY_BOT_SOUL,
  type BotSoulState,
  type PublicBot,
} from '@/lib/gateway/bots';

export type BotDetailSheetProps = {
  /** The Bot to describe; null renders nothing (sheet dismissed). */
  bot: PublicBot | null;
  /**
   * This Bot's standing instructions, read on demand by the parent. Absent on
   * a Gate that cannot serve `bots.get`, which renders as an honest "could not
   * be read" rather than as "this Bot has none".
   */
  soul?: BotSoulState;
  onClose: () => void;
  /**
   * Opens this Bot's chat — the parent owns that navigation (same path a
   * roster tap takes). Hidden for Bots the routing verdict refuses, so the
   * row never invites a guaranteed send failure.
   */
  onMessage?: () => void;
  /**
   * Opens the edit form prefilled with this Bot — the parent owns that sheet.
   * The row hides itself for the default profile, which the Gate refuses to
   * edit (ADR 0011).
   */
  onEdit?: () => void;
  /**
   * Re-run the same `bots.get` read the detail effect runs. Rendered only
   * on the failed-first-read soul path, so no button without a handler
   * and none over a loaded soul.
   */
  onRetry?: () => void;
  /**
   * Export this Bot as a handoff packet and open the share sheet (D6). The
   * parent supplies it only where a share sheet exists, so no button is drawn
   * that cannot finish. A packet never carries memory or credentials.
   */
  onExport?: () => void;
  /**
   * The parent's line for the last refused export, or nothing after a
   * successful share / a dismissal. Rendered under the Export row so a tap
   * that opened no sheet says so instead of vanishing.
   */
  exportNotice?: string;
  /** Clears `exportNotice` — the parent owns that state. */
  onDismissExportNotice?: () => void;
  /** Opens the Look studio for this Bot — its form, face and colour, kept on this device. */
  onChangeLook?: () => void;
  /** Chat opens on this Bot. */
  isDefault?: boolean;
  onMakeDefault?: () => void;
  /** It has a place in the drawer. */
  pinned?: boolean;
  onTogglePin?: () => void;
  /** Its next routine in words; absent while this Gate's routines are unread. */
  next?: string;
  /** Time spent replying today; absent when unknown or none. */
  today?: string;
  /** The models this phone picked, by Bot id. */
  picked?: Readonly<Record<string, string>>;
  /** Why the last default or pin did not hold. */
  choiceNotice?: string;
};

/** A description longer than this is read in the body, which scrolls, not in the fixed head. */
const NOTE_MAX_CHARS = 120;
/** A soul longer than this can push the sheet's actions off a short phone. */
const SOUL_COLLAPSE_CHARS = 280;
const SOUL_COLLAPSE_LINES = 4;
/** The collapsed soul keeps this many lines, enough to recognise the Bot. */
const SOUL_PREVIEW_LINES = 3;

/**
 * Whether a soul should open as a preview rather than in full. Both lengths
 * count: prose wraps past the character budget, and a stack of short lines is
 * just as tall. The sheet is how an operator reaches the auto-approve row,
 * memory, model pin and actions, so a long soul must not bury them.
 */
function soulNeedsCollapse(soul: string): boolean {
  return soul.length > SOUL_COLLAPSE_CHARS || soul.split('\n').length > SOUL_COLLAPSE_LINES;
}

/**
 * The roster row's detail surface: description, model pin, routing state
 * with its fix, and the profile id. Everything here was already on the
 * roster payload — long-press a row to read what one line cannot carry,
 * then act: message the Bot, copy the id for host-side commands, or edit
 * what the Gate holds.
 */
export function BotDetailSheet({
  bot,
  soul,
  onClose,
  onMessage,
  onEdit,
  onRetry,
  onExport,
  exportNotice,
  onDismissExportNotice,
  onChangeLook,
  isDefault = false,
  onMakeDefault,
  pinned,
  onTogglePin,
  next,
  today,
  picked,
  choiceNotice,
}: BotDetailSheetProps) {
  const [held, setHeld] = useState(bot);
  // The soul's disclosure is per sheet-open: opening resets it to the default
  // (a long soul starts as a preview), a different Bot shown in the same sheet
  // resets it again, and nothing survives a dismissal. The closing render keeps
  // its shape so the sheet does not visibly snap while it animates away.
  const [soulDisclosure, setSoulDisclosure] = useState<{
    botId: string | null;
    open: boolean;
    expanded: boolean;
  }>({ botId: null, open: false, expanded: false });
  if (bot && bot !== held) setHeld(bot);
  const sheetOpen = bot !== null;
  if (sheetOpen !== soulDisclosure.open) {
    setSoulDisclosure(
      sheetOpen
        ? { botId: bot?.id ?? null, open: true, expanded: false }
        : { ...soulDisclosure, open: false },
    );
  } else if (sheetOpen && soulDisclosure.botId !== (bot?.id ?? null)) {
    setSoulDisclosure({ botId: bot?.id ?? null, open: true, expanded: false });
  }
  const crest = useBotCrest((bot ?? held)?.id ?? '', (bot ?? held)?.displayName);
  if (!held) return null;
  const shown = bot ?? held;
  const detail = describeBotDetail(shown);
  // Memory files are a Hermes profile's own tree (ADR 0016). An OpenCode,
  // Claude Code or Codex Bot has none, so the pane is not drawn at all — a
  // panel that only ever answers "could not be read" is a refusal with extra
  // steps.
  const features = botProfileFeatures(shown.runtime);
  const writable = botRuntimeWritable(shown.runtime);
  const soulState = soul ?? EMPTY_BOT_SOUL;
  const soulNote = botSoulCopy(soulState);
  const soulText = soulState.soul?.trim() ?? '';
  const soulIsLong = soulNeedsCollapse(soulText);
  const soulCollapsed = soulIsLong && !soulDisclosure.expanded;
  const soulExpanded = soulIsLong && soulDisclosure.expanded;
  const about = detail.description || 'No description yet.';
  const aboutFitsHead = about.length <= NOTE_MAX_CHARS;

  const toggleSoul = () => {
    setSoulDisclosure((current) => ({ ...current, expanded: !current.expanded }));
  };

  const handleCopyId = async () => {
    try {
      await Clipboard.setStringAsync(detail.id);
      await haptics.success();
    } catch {
      // Clipboard refused: the tap still happened; nothing to copy.
    }
  };

  return (
    <BaseSheet
      visible={!!bot}
      title={detail.name}
      tone={crest.tone}
      note={aboutFitsHead ? about : undefined}
      hero={<BotAvatar botId={shown.id} name={shown.displayName} size={96} wake />}
      onClose={onClose}
      closeLabel="Dismiss">
      <ScrollView
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}>
        {aboutFitsHead ? null : (
          <Text variant="body" color="secondary" style={styles.about}>
            {about}
          </Text>
        )}

        <BotDetailTop
          bot={shown}
          next={next}
          today={today}
          picked={picked?.[shown.id]}
          isDefault={isDefault}
          pinned={pinned}
          onMessage={detail.messagable ? onMessage : undefined}
          onMakeDefault={detail.messagable && !isDefault ? onMakeDefault : undefined}
          onTogglePin={onTogglePin}
          onChangeLook={onChangeLook}
          notice={choiceNotice}
        />

        <View style={styles.facts}>
          <View style={styles.fact}>
            {/* The same chevron/haptic disclosure DisclosureRow draws for a
                section, kept as a micro fact head: SOUL sits among this
                sheet's fact labels, not in a stack of section cards. */}
            {soulIsLong ? (
              <PressableScale
                onPress={async () => {
                  await haptics.selection();
                  toggleSoul();
                }}
                accessibilityRole="button"
                accessibilityLabel={soulExpanded ? 'Soul, shown in full' : 'Soul, preview shown'}
                accessibilityState={{ expanded: soulExpanded }}
                hitSlop={8}
                style={styles.soulHeader}>
                <Text variant="caption" color="tertiary">
                  Soul
                </Text>
                <Icon
                  name={
                    soulExpanded
                      ? { ios: 'chevron.up', android: 'expand_less', web: 'expand_less' }
                      : { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
                  }
                  size={16}
                  color="textTertiary"
                />
              </PressableScale>
            ) : (
              <Text variant="caption" color="tertiary">
                Soul
              </Text>
            )}
            {soulState.soul ? (
              <>
                <Text
                  variant="body"
                  color="secondary"
                  numberOfLines={soulCollapsed ? SOUL_PREVIEW_LINES : undefined}>
                  {soulText}
                </Text>
                {soulCollapsed ? (
                  <PressableScale
                    onPress={async () => {
                      await haptics.selection();
                      toggleSoul();
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Show the whole soul"
                    hitSlop={8}
                    style={styles.soulShowAll}>
                    <Text variant="caption" color="accent">
                      Show all
                    </Text>
                  </PressableScale>
                ) : null}
              </>
            ) : null}
            {soulNote ? (
              <Text variant="caption" color={soulState.failed ? 'statusDisconnected' : 'tertiary'}>
                {soulNote}
              </Text>
            ) : null}
            {!soulState.loaded && !soulState.failed ? (
              <Skeleton width="90%" height={44} />
            ) : null}
            {!soulState.loaded && soulState.failed && onRetry ? (
              <Button label="Retry" variant="ghost" size="sm" onPress={onRetry} />
            ) : null}
          </View>

        {/* D1: the per-Bot auto-approve opt-in (read-only classes only). */}
        <BotApprovalPolicyRow botId={shown.id} />

        {/* P2: the Bot's memory, read on demand from the Gate host. */}
        {features.memory ? <BotMemoryPane botId={shown.id} /> : null}

        <View>
          <FactRow name="Model pin">
            {detail.modelPin ? (
              <Text variant="callout" style={styles.value}>
                {detail.modelPin}
              </Text>
            ) : (
              <Text variant="callout" color="secondary" style={styles.value}>
                Unpinned — uses the gateway default
              </Text>
            )}
          </FactRow>
          <FactRow name="Routing" ruled>
            <Text variant="callout" color={detail.routingNext ? 'accent' : undefined} style={styles.value}>
              {detail.routingTitle}
            </Text>
          </FactRow>
          {detail.routingNext ? (
            <Text variant="caption" color="secondary" style={styles.routingNext}>
              {detail.routingNext}
            </Text>
          ) : null}
          <FactRow name="Profile id" ruled>
            <Text variant="mono" style={styles.value}>
              {detail.id}
            </Text>
          </FactRow>
        </View>

        <View style={styles.rows}>
          <ListRow
            title="Copy profile id"
            subtitle="For host-side hermes -p commands"
            icon={{ ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' }}
            chevron={false}
            onPress={() => void handleCopyId()}
          />
          {onEdit && detail.editable && writable ? (
            <ListRow
              title="Edit Bot"
              subtitle="Description, soul, and model pin"
              icon={{ ios: 'pencil', android: 'edit', web: 'edit' }}
              chevron={false}
              onPress={onEdit}
            />
          ) : null}
          {onExport ? (
            <ListRow
              title="Export handoff"
              subtitle="Soul, routines and skills — never memory or credentials"
              icon={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }}
              chevron={false}
              onPress={onExport}
            />
          ) : null}
          {onExport && exportNotice ? (
            <PressableScale
              onPress={onDismissExportNotice}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Dismiss export notice"
              style={styles.exportNotice}>
              <Text variant="caption" color="accent">
                {exportNotice}
              </Text>
            </PressableScale>
          ) : null}
        </View>
      </View>
      </ScrollView>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  about: { textAlign: 'center' },
  value: { flexShrink: 1, textAlign: 'right' },
  routingNext: { marginHorizontal: Spacing.two, paddingBottom: Spacing.two },
  scroll: {
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  facts: {
    gap: Spacing.two,
  },
  // A row pads its own words by 8; hung out by that, they sit on the sheet's margin.
  rows: { marginHorizontal: -Spacing.two, gap: Spacing.two },
  fact: {
    gap: 2,
  },
  soulHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: Spacing.one,
    minHeight: 24,
  },
  soulShowAll: {
    alignSelf: 'flex-start',
    justifyContent: 'center',
    minHeight: 24,
  },
  exportNotice: {
    paddingHorizontal: Spacing.two,
  },
});
