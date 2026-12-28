/** The live-at-the-desk card on the opening: one tap opens that chat. */
import { memo, useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { PressableScale, Text as UiText } from '@/components/ui';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import type { AllChat } from '@/lib/gateway/all-chats';
import { deskWords } from '@/lib/work/work';
import { AMBER, DIM } from '@/components/work/tokens';

export type DeskCardProps = {
  chat: AllChat;
  onOpen: (chat: AllChat) => void;
  /** Two or more live chats add "and 1 more at your desk". */
  more?: number;
  onMore?: () => void;
};

/** Breathes while a reply is running at the desk; still otherwise. */
function Beat({ working, color }: { working: boolean; color: string }) {
  const moves = !useReducedMotion() && working;
  const opacity = useSharedValue(1);
  useEffect(() => {
    if (!moves) return undefined;
    opacity.value = withRepeat(withTiming(0.4, { duration: 1400 }), -1, true);
    return () => { opacity.value = 1; };
  }, [moves, opacity]);
  const breath = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return <Animated.View style={[styles.beat, working ? styles.beatWorking : styles.beatStill, { backgroundColor: color }, breath]} />;
}

export const DeskCard = memo(function DeskCard({ chat, onOpen, more = 0, onMore }: DeskCardProps) {
  const { tone } = useBotCrest(chat.scope.botId ?? '', chat.title);
  const beat = chat.desk === 'working';
  return (
    <View style={[styles.card, { borderColor: `${tone.from}99` }]}>
      <Pressable
        onPress={() => onOpen(chat)}
        accessibilityRole="button"
        accessibilityLabel={`${chat.title}. ${deskWords(chat.desk, chat.folder?.name)}`}
        style={styles.row}
      >
        <View style={[styles.orb, { backgroundColor: tone.from }]}>
          <UiText variant="caption" style={styles.orbText}>
            {chat.title.slice(0, 1).toUpperCase()}
          </UiText>
        </View>
        <View style={styles.body}>
          <Text style={styles.title} numberOfLines={1}>
            {chat.title}
          </Text>
          <View style={styles.subRow}>
            <Beat working={beat} color={tone.from} />
            <Text style={styles.sub} numberOfLines={1}>
              {deskWords(chat.desk, chat.folder?.name)}
            </Text>
          </View>
        </View>
        <Text style={styles.chevron}>›</Text>
      </Pressable>
      {more > 0 && onMore ? (
        <PressableScale onPress={onMore} accessibilityRole="button" accessibilityLabel="Open all chats" style={styles.more}>
          <UiText variant="caption" style={{ color: DIM }}>
            {`and ${more} more at your desk`}
          </UiText>
        </PressableScale>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 26,
    overflow: 'hidden',
    backgroundColor: '#111116',
    borderWidth: StyleSheet.hairlineWidth,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 74, paddingHorizontal: 16, paddingVertical: 14 },
  orb: { width: 44, height: 44, borderRadius: 22, justifyContent: 'center', alignItems: 'center' },
  orbText: { color: '#0b1018', fontWeight: '600', fontSize: 16 },
  body: { flex: 1 },
  title: { fontFamily: 'InstrumentSerif_Regular', fontSize: 24, color: '#fff' },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  sub: { fontSize: 14, color: '#b9bdc9', flexShrink: 1 },
  beat: { width: 8, height: 8, borderRadius: 4 },
  beatWorking: { boxShadow: `0 0 10px 1px ${AMBER}cc` },
  beatStill: { opacity: 0.7 },
  chevron: { color: '#8A8F98', fontSize: 20 },
  more: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 20, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#ffffff12' },
});
