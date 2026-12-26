import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { litGround } from '@/components/material/ground';
import { StandingGem } from '@/components/material/standing-gem';
import { Glyph } from '@/components/material/glyph';
import { PressableScale, Text, type IconName } from '@/components/ui';
import { FontFamily, Palette } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { nameToWrap } from '@/lib/routines/day-words';

const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const PLUS = { ios: 'plus', android: 'add', web: 'add' } as const;
const GEM = 52;

type RoutineCardProps = {
  itemKey: string;
  name: string;
  line: string;
  /** The line says something went wrong. */
  wrong?: boolean;
  /** Its next time, on the right. */
  clock?: string;
  meridiem?: string;
  /** The whole of it, for a screen reader. */
  said: string;
  paused?: boolean;
  /** Up to three Bot ids, separated by newlines. The same Bot twice in a row is one. */
  bots: string;
  /** What the round key does, where a card has no time of its own. */
  act?: 'run' | 'start';
  disabled?: boolean;
  busy?: boolean;
  onOpen: (key: string) => void;
  onAct?: (key: string) => void;
};

/** One routine, in the light of the Bot that does it. */
function RoutineCardInner({
  itemKey,
  name,
  line,
  wrong = false,
  clock,
  meridiem,
  said,
  paused = false,
  bots,
  act,
  disabled = false,
  busy = false,
  onOpen,
  onAct,
}: RoutineCardProps) {
  const ids = bots.split('\n').filter(Boolean);
  const lead = useBotCrest(ids[0] ?? itemKey, name);
  return (
    <View style={[styles.card, litGround(lead.tone, paused ? 0.4 : 1)]}>
      <PressableScale accessibilityRole="button" accessibilityLabel={said} onPress={() => onOpen(itemKey)} style={styles.main}>
        <View style={[styles.gem, paused ? styles.dim : null]}>
          <Pile ids={ids.length > 0 ? ids : [itemKey]} name={name} />
        </View>
        <View style={styles.copy}>
          <Text numberOfLines={2} style={styles.name}>{nameToWrap(name)}</Text>
          <Text numberOfLines={2} color={wrong ? undefined : 'secondary'} style={[styles.line, wrong ? styles.wrong : null]}>{line}</Text>
        </View>
        {clock ? (
          <Text numberOfLines={1} maxFontSizeMultiplier={1.3} style={styles.clock}>
            {clock}
            {meridiem ? <Text maxFontSizeMultiplier={1.3} style={styles.meridiem}>{` ${meridiem}`}</Text> : null}
          </Text>
        ) : null}
      </PressableScale>
      {act && onAct ? (
        <Go
          icon={act === 'run' ? PLAY : PLUS}
          label={act === 'start' ? `Start ${name}` : busy ? `Running ${name}` : `Run ${name}`}
          disabled={disabled || busy}
          busy={busy}
          onPress={() => onAct(itemKey)}
        />
      ) : null}
    </View>
  );
}

export const RoutineCard = memo(RoutineCardInner);

/** Two or three Bots stand together, the first in front. */
function Pile({ ids, name }: { ids: string[]; name: string }) {
  if (ids.length === 1) return <StandingGem botId={ids[0]} name={name} size={GEM} mirror={0} />;
  const size = 34;
  const spots = ids.length === 2 ? [[0, 16], [20, 6]] : [[9, 18], [-4, 0], [24, 0]];
  return (
    <View style={styles.pile}>
      {ids.slice(0, 3).map((id, at) => (
        <View key={`${id}-${at}`} style={{ position: 'absolute', left: spots[at][0], top: spots[at][1], zIndex: 3 - at }}>
          {at === 0 ? <StandingGem botId={id} size={size} mirror={0} /> : <BotAvatar botId={id} size={size} animated={false} />}
        </View>
      ))}
    </View>
  );
}

function Go({ icon, label, disabled, busy, onPress }: { icon: IconName; label: string; disabled: boolean; busy: boolean; onPress: () => void }) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={styles.go}>
      <Glyph name={icon} size={20} color={disabled ? 'textTertiary' : 'textPrimary'} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: { minHeight: 92, borderRadius: 26, marginTop: 11, flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  main: { flexGrow: 1, flexShrink: 1, minHeight: 92, flexDirection: 'row', alignItems: 'center', gap: 12, paddingRight: 16, paddingVertical: 12 },
  gem: { width: 76, paddingLeft: 19, height: GEM, marginTop: -6 },
  pile: { width: GEM, height: GEM },
  dim: { opacity: 0.6 },
  copy: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  name: { fontFamily: FontFamily.sans, fontSize: 16, lineHeight: 20 },
  line: { fontSize: 14, lineHeight: 18, marginTop: 2 },
  wrong: { color: Palette.statusDisconnected },
  clock: { fontFamily: FontFamily.serif, fontSize: 28, lineHeight: 34, flexShrink: 0 },
  meridiem: { fontFamily: FontFamily.serif, fontSize: 15 },
  go: { width: 48, height: 48, borderRadius: 24, marginRight: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255, 255, 255, 0.09)' },
});
