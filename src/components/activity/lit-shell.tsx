import type { ReactNode } from 'react';
import { StyleSheet, Text as RNText, View } from 'react-native';

import { CARD_GROUND, CARD_RADIUS, CardLight, WorkingLine } from '@/components/bots/bot-card';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { Icon } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import type { FigureMood } from '@/components/avatar/bot-figure';
import { BRAND_TONE } from '@/lib/stage/lamp';
import { hexAlpha } from '@/lib/stage/composer-light';

const LAMP = { x: 12, above: 0, reachX: 70, reachY: 120, strength: 0.8 };

/** The crest light of whoever a card is about; the brand's with no Bot. */
export function useLaneTone(botId?: string) {
  const crest = useBotCrest(botId ?? '');
  return botId ? crest.tone : BRAND_TONE;
}

/** A card lit from its upper left by the Bot it is about. */
export function LitShell({
  botId,
  waiting = false,
  working = false,
  padding = 16,
  children,
}: {
  botId?: string;
  waiting?: boolean;
  working?: boolean;
  padding?: number;
  children: ReactNode;
}) {
  const tokens = useTokens();
  const tone = useLaneTone(botId);
  return (
    <View style={[styles.card, { padding }]}>
      <CardLight tone={tone} lamp={LAMP} />
      {working ? <WorkingLine color={tone.from} /> : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.edge,
          waiting
            ? { borderColor: hexAlpha(tokens.statusConnecting, 0.5), borderWidth: 1.5 }
            : { borderTopColor: hexAlpha(tone.from, 0.34) },
        ]}
      />
      {children}
    </View>
  );
}

/** A Bot's face, or the tile that stands where there is no Bot. */
export function Face({
  botId,
  size,
  mood,
  tile = 'terminal',
  mark,
}: {
  botId?: string;
  size: number;
  mood?: FigureMood;
  tile?: 'terminal' | 'shield';
  /** A named backend's monogram, worn when there is no Bot. */
  mark?: string;
}) {
  const tokens = useTokens();
  if (botId) return <BotAvatar botId={botId} size={size} mood={mood} />;
  const circle = [styles.tile, { width: size, height: size, borderRadius: size / 2, backgroundColor: '#1d1d23', boxShadow: 'inset 0px 1px 0px rgba(255, 255, 255, 0.16)' }];
  if (mark) {
    // A picture, not words: the row beside it already says the name.
    return (
      <View style={circle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <RNText
          allowFontScaling={false}
          style={{ fontFamily: FontFamily.sansSemiBold, fontSize: size * 0.34, color: tokens.textSecondary }}>
          {mark}
        </RNText>
      </View>
    );
  }
  return (
    <View style={circle}>
      <Icon
        name={
          tile === 'shield'
            ? { ios: 'checkmark.shield', android: 'verified_user', web: 'verified_user' }
            : { ios: 'terminal', android: 'terminal', web: 'terminal' }
        }
        size={Math.round(size * 0.48)}
        color="textSecondary"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: CARD_GROUND, borderRadius: CARD_RADIUS, overflow: 'hidden' },
  edge: { borderRadius: CARD_RADIUS, borderWidth: 1, borderColor: 'transparent' },
  tile: { alignItems: 'center', justifyContent: 'center' },
});
