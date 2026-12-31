/** Up to four Bots across the top of the drawer, and the line about them. */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { StandingGem } from '@/components/material/standing-gem';
import { PressableScale, Text } from '@/components/ui';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import type { BotState } from '@/lib/activity/bot-state';
import type { PublicBot } from '@/lib/gateway/bots';
import { haptics } from '@/lib/haptics';

/** What a press or a hold needs of a Bot. */
export type DrawerBot = Pick<PublicBot, 'id' | 'displayName'>;

/**
 * What a press on the line under the Bots does: re-read the roster, or re-open
 * the Bot whose tap failed. A refused pin has nothing to try again; its words
 * say what to do instead.
 */
export type TeamNoteRetry = { kind: 'read' } | { kind: 'open'; bot: DrawerBot };
export type TeamNote = { message: string; retry?: TeamNoteRetry };

const SPOKEN: Partial<Record<ShownState, string>> = {
  waiting: ', waiting on you',
  working: ', working',
  down: ', Hermes is down',
  starting: ', Hermes is starting',
  setup: ', needs setup',
};

/** Only what a gem says something about, so a change nobody sees redraws nothing. */
type ShownState = BotState['kind'] | 'starting';

function shownState(state: BotState | undefined): ShownState | undefined {
  if (state?.kind === 'down' && state.starting) return 'starting';
  return state && SPOKEN[state.kind] ? state.kind : undefined;
}

/**
 * One Bot. Its own memo boundary, on names and words rather than the Bot
 * itself: a change of state redraws the one Bot it is about, and a roster read
 * again redraws none.
 */
const DrawerBotGem = memo(function DrawerBotGem({
  botId,
  name,
  state,
  pinned,
  onPress,
  onHold,
}: {
  botId: string;
  name: string;
  state: ShownState | undefined;
  pinned: boolean;
  onPress: (bot: DrawerBot) => void;
  onHold: (botId: string) => void;
}) {
  const tokens = useTokens();
  const { tone } = useBotCrest(botId, name);
  // Working wears the Bot's own colour; what needs you wears the amber it
  // wears everywhere else.
  const dot = state === 'working' ? tone.from : tokens.statusConnecting;
  const hold = async () => {
    await haptics.selection();
    onHold(botId);
  };
  return (
    <PressableScale
      onPress={async () => {
        await haptics.selection();
        onPress({ id: botId, displayName: name });
      }}
      onLongPress={hold}
      accessibilityRole="button"
      accessibilityLabel={`Chat with ${name}${(state && SPOKEN[state]) ?? ''}`}
      accessibilityActions={[{ name: 'longpress', label: pinned ? 'Unpin' : 'Pin' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'longpress') void hold();
      }}
      style={styles.gem}>
      <View style={state === 'down' || state === 'starting' ? { opacity: 0.5 } : undefined}>
        <StandingGem botId={botId} name={name} size={52} pool={0.6} mirror={0.22} />
        {state === 'waiting' || state === 'working' ? (
          <View style={[styles.dot, { backgroundColor: dot, borderColor: tokens.background }]} />
        ) : null}
      </View>
      <View style={styles.words}>
        {/* Two words take two lines. One word would break in the middle, so it
            shrinks to fit instead. */}
        <Text
          variant="caption"
          color="secondary"
          numberOfLines={name.includes(' ') ? 2 : 1}
          adjustsFontSizeToFit={!name.includes(' ')}
          minimumFontScale={0.75}
          style={styles.label}>
          {name}
        </Text>
        {state === 'down' || state === 'starting' ? (
          <Text variant="caption" color="tertiary" numberOfLines={2} style={styles.label}>
            {state === 'starting' ? 'Hermes is starting' : 'Hermes is down'}
          </Text>
        ) : null}
        {state === 'setup' ? (
          <Text variant="caption" numberOfLines={2} style={[styles.label, { color: tokens.statusConnecting }]}>
            Needs setup
          </Text>
        ) : null}
      </View>
    </PressableScale>
  );
});

/**
 * With nothing pinned the first four stand in, and the drawer says how to
 * choose. The line under them owns up to a roster that could not be read, a Bot
 * that would not open, or a fifth pin.
 */
export function DrawerBots({
  bots,
  hint,
  teach,
  states,
  note,
  onPressBot,
  onHoldBot,
  onRetry,
}: {
  bots: readonly PublicBot[];
  hint: boolean;
  /** Nobody has pinned on this phone yet. */
  teach: boolean;
  states: ReadonlyMap<string, BotState>;
  note: TeamNote | null;
  onPressBot: (bot: DrawerBot) => void;
  onHoldBot: (botId: string) => void;
  onRetry: (retry: TeamNoteRetry) => void;
}) {
  const retry = note?.retry;
  if (bots.length === 0 && !note) return null;
  return (
    <View style={styles.section} testID={hint ? 'drawer-Your team' : 'drawer-Pinned'}>
      {bots.length > 0 ? (
        <View style={styles.gems}>
          {bots.map((bot) => (
            <DrawerBotGem
              key={bot.id}
              botId={bot.id}
              name={bot.displayName}
              state={shownState(states.get(bot.id))}
              pinned={!hint}
              onPress={onPressBot}
              onHold={onHoldBot}
            />
          ))}
        </View>
      ) : null}
      {hint && teach && bots.length > 0 ? (
        <Text variant="caption" color="secondary" style={styles.hint}>
          Hold a Bot to pin it
        </Text>
      ) : null}
      {note && retry ? (
        <PressableScale
          onPress={() => onRetry(retry)}
          accessibilityRole="button"
          accessibilityLabel={`${note.message.replace(/\.$/, '')}. Try again.`}
          style={styles.note}>
          <Text variant="caption" color="secondary">
            {note.message} · Try again
          </Text>
        </PressableScale>
      ) : note ? (
        <View accessibilityLiveRegion="polite" style={styles.note}>
          <Text variant="caption" color="secondary">
            {note.message}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: 26 },
  hint: { marginTop: 10 },
  gems: { flexDirection: 'row', gap: 4, marginLeft: -6 },
  // Four across 316; narrower phones share what there is.
  gem: { flex: 1, maxWidth: 78, minHeight: 44, alignItems: 'center', gap: 15 },
  words: { alignSelf: 'stretch', gap: 2 },
  dot: { position: 'absolute', top: -3, right: -3, width: 17, height: 17, borderRadius: 9, borderWidth: 3 },
  label: { fontSize: 13.5, lineHeight: 17, textAlign: 'center', alignSelf: 'stretch' },
  note: { minHeight: 44, justifyContent: 'center' },
});
