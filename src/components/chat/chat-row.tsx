/** One chat in a list: whose it is, what it is called, and what it needs. */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { VersutusMark } from '@/components/brand/versutus-mark';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { PressableScale, Text } from '@/components/ui';
import { useTokens } from '@/hooks/use-tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import type { AllChat } from '@/lib/gateway/all-chats';
import { scopeKey } from '@/lib/gateway/all-chats-store';
import { haptics } from '@/lib/haptics';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

export type ChatRowState = 'waiting' | 'working';
export type ChatAction = 'pin' | 'rename' | 'delete';

export function chatKey(chat: AllChat): string {
  return `${scopeKey(chat.scope)}:${chat.id}`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The time as the phone's language writes it, without a leading zero. */
function clockTime(at: number): string {
  return new Date(at)
    .toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/^0(?=\d)/, '');
}

/** The clock for today, the day within a week, the date before that. */
export function chatWhen(lastActive: number, now: number): string {
  if (!lastActive) return '';
  if (now - lastActive < 60_000) return 'Now';
  const then = new Date(lastActive);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (lastActive >= midnight.getTime()) return clockTime(lastActive);
  midnight.setDate(midnight.getDate() - 6);
  return lastActive >= midnight.getTime() ? DAYS[then.getDay()] : `${MONTHS[then.getMonth()]} ${then.getDate()}`;
}

type ChatRowProps = {
  chat: AllChat;
  state?: ChatRowState;
  /** The chat that is open. */
  lit: boolean;
  /** Held: lifted, with its actions under it. */
  held?: boolean;
  /** The Bot's name; a chat with no Bot says where it runs instead. */
  botName?: string;
  /** The second line, where every row is the same Bot's; '' for none. */
  detail?: string;
  /** No gem: the list already says whose chats these are. */
  bare?: boolean;
  /** On its Bot's own card: one line, with no gem. */
  under?: boolean;
  /** Dimmer than the one above it. */
  quiet?: boolean;
  /** The light under the open chat, when it takes a Bot's colour. */
  tone?: string;
  when: string;
  /** Both are handed the row's key, so a row never holds on to an old chat. */
  onPress: (key: string) => void;
  onHold: (key: string) => void;
  onAction: (key: string, action: ChatAction) => void;
};

function BotGem({ botId, name }: { botId: string; name?: string }) {
  return <BotAvatar botId={botId} name={name} size={38} />;
}

/** "Working", in the colour of whoever is doing it. */
function Working({ botId, name }: { botId?: string; name?: string }) {
  const tokens = useTokens();
  const { tone } = useBotCrest(botId ?? '', name);
  return (
    <Text variant="caption" numberOfLines={1} style={{ color: botId ? tone.from : tokens.accent }}>
      Working
    </Text>
  );
}

export const ChatRow = memo(
  function ChatRow({ chat, state, lit, held, botName, detail, bare, under, quiet, tone, when, onPress, onHold, onAction }: ChatRowProps) {
    const tokens = useTokens();
    const key = chatKey(chat);
    const botId = chat.scope.botId;
    const second = state === 'waiting' ? 'Needs your answer' : state === 'working' ? 'Working' : (detail ?? botName ?? 'Direct chat');
    const hold = async () => {
      await haptics.selection();
      onHold(key);
    };
    return (
      <PressableScale
        onPress={() => onPress(key)}
        onLongPress={hold}
        accessibilityRole="button"
        accessibilityLabel={[chat.title, second, when].filter(Boolean).join(', ')}
        accessibilityState={{ selected: lit }}
        accessibilityActions={[
          { name: 'pin', label: chat.pinned ? 'Unpin' : 'Pin' },
          { name: 'rename', label: 'Rename' },
          { name: 'delete', label: 'Delete' },
        ]}
        onAccessibilityAction={(event) => onAction(key, event.nativeEvent.actionName as ChatAction)}
        style={[
          styles.row,
          under && styles.under,
          lit &&
            !held && [
              glow(
                `radial-gradient(70% 160% at 0% 50%, ${hexAlpha(tone ?? tokens.accentDeep, 0.28)} 0%, ${hexAlpha(tone ?? tokens.accentDeep, 0.06)} 90%)`,
              ),
              styles.lip,
              { borderTopColor: hexAlpha(tone ?? tokens.accent, 0.3) },
            ],
          held && [styles.held, styles.lip, { backgroundColor: hexAlpha(tone ?? tokens.accentDeep, 0.24), borderTopColor: hexAlpha(tone ?? tokens.accent, 0.4) }],
        ]}>
        {bare || under ? null : botId ? <BotGem botId={botId} name={botName} /> : <VersutusMark size={38} />}
        <View style={styles.words}>
          <Text
            variant="callout"
            color={quiet && !lit && !held ? 'secondary' : 'primary'}
            numberOfLines={held ? 2 : 1}
            style={[styles.title, under && styles.underTitle]}>
            {chat.title}
          </Text>
          {state === 'working' ? (
            <Working botId={botId} name={botName} />
          ) : second && !(under && !state) ? (
            <Text
              variant="caption"
              color={state === 'waiting' ? 'statusConnecting' : 'tertiary'}
              numberOfLines={1}>
              {second}
            </Text>
          ) : null}
        </View>
        {when ? (
          <Text variant="caption" color="tertiary" style={under ? styles.underWhen : undefined}>
            {when}
          </Text>
        ) : null}
      </PressableScale>
    );
  },
  // A list read again hands every row a new object; only a change that shows redraws.
  (a, b) =>
    a.chat.id === b.chat.id &&
    a.chat.title === b.chat.title &&
    a.chat.pinned === b.chat.pinned &&
    a.chat.scope.botId === b.chat.scope.botId &&
    a.chat.scope.backendId === b.chat.scope.backendId &&
    a.state === b.state &&
    a.lit === b.lit &&
    a.held === b.held &&
    a.botName === b.botName &&
    a.detail === b.detail &&
    a.bare === b.bare &&
    a.under === b.under &&
    a.quiet === b.quiet &&
    a.tone === b.tone &&
    a.when === b.when &&
    a.onPress === b.onPress &&
    a.onHold === b.onHold &&
    a.onAction === b.onAction,
);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    minHeight: 58,
    marginLeft: -12,
    paddingVertical: 6,
    paddingLeft: 12,
    paddingRight: 14,
    borderRadius: 20,
  },
  under: { minHeight: 34, gap: 10, marginLeft: -10, marginRight: -8, paddingVertical: 3, paddingLeft: 10, paddingRight: 8, borderRadius: 14 },
  underTitle: { fontSize: 15, lineHeight: 20 },
  underWhen: { fontSize: 13.5, lineHeight: 18 },
  lip: { borderTopWidth: 1 },
  held: { borderRadius: 22, marginTop: 4, paddingVertical: 8 },
  words: { flex: 1, minWidth: 0 },
  title: { fontSize: 16, lineHeight: 21 },
});
