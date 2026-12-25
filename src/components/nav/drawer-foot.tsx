/** The places the tabs do not hold, the PC, and a new chat. */
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { PulsingDot, statusColor, statusLabel } from '@/components/connection-badge';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { DayRing } from '@/components/material/liquid';
import type { DrawerBot } from '@/components/nav/drawer-bots';
import { Icon, PressableScale, Text } from '@/components/ui';
import { MiniGlass } from '@/components/usage/mini-glass';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import type { ConnectionStatus } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';
import { hourTone } from '@/lib/material/day-hours';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';
import type { PlanGlance } from '@/lib/usage/glance';

export type DrawerPlace = 'council' | 'routines' | 'usage' | 'settings';

const TILE = { width: 66, height: 62 };

/** Usage’s mark: the plan’s own glass, or the chart where there is no plan to show. */
function UsageMark({ glass }: { glass: PlanGlance | null | undefined }) {
  if (!glass) {
    return (
      <View style={[styles.tile, styles.dark]}>
        <Icon name={{ ios: 'chart.bar', android: 'bar_chart', web: 'bar_chart' }} size={24} color="textPrimary" />
      </View>
    );
  }
  return (
    <View style={styles.tile}>
      <MiniGlass planId={glass.planId} left={glass.left} width={27} height={46} glow={0.8} />
    </View>
  );
}

/** Routines’ mark: the day’s ring, filled to now. */
function DayMark({ day }: { day: number }) {
  const ink = hourTone(day * 24);
  return (
    <View
      style={[
        styles.tile,
        glow(`radial-gradient(60% 60% at 50% 50%, ${hexAlpha(ink.to, 0.75)}, ${hexAlpha(ink.to, 0.16)} 100%)`),
      ]}>
      <DayRing {...TILE} x={TILE.width / 2} y={TILE.height / 2} radius={18.5} thick={7.5} now={day} />
    </View>
  );
}

/** Council’s mark: the Bots who would sit on it. */
const CouncilMark = memo(function CouncilMark({ bots }: { bots: readonly DrawerBot[] }) {
  if (bots.length === 0) {
    return (
      <View style={[styles.tile, styles.dark]}>
        <Icon name={{ ios: 'person.3', android: 'groups', web: 'groups' }} size={24} color="textPrimary" />
      </View>
    );
  }
  // The middle one stands in front, so it is drawn last.
  return (
    <View style={[styles.tile, styles.dark]}>
      {bots.slice(0, 3).map((_, at, seats) => {
        const seat = seats.length - 1 - at;
        const bot = bots[seat];
        const [left, top, size] = SEATS[seat];
        return (
          <View key={bot.id} style={{ position: 'absolute', left, top }}>
            <BotAvatar botId={bot.id} name={bot.displayName} size={size} animated={false} />
          </View>
        );
      })}
    </View>
  );
});
const SEATS = [
  [19, 23, 28],
  [6, 14, 26],
  [35, 13, 26],
] as const;

const PLACES: { place: DrawerPlace; title: string }[] = [
  { place: 'usage', title: 'Usage' },
  { place: 'routines', title: 'Routines' },
  { place: 'council', title: 'Council' },
  { place: 'settings', title: 'Settings' },
];

export const DrawerFoot = memo(function DrawerFoot({
  status,
  gateName,
  gateSubtitle,
  bottomInset,
  places,
  onOpenGate,
  onStartChat,
  glass,
  council,
  day,
}: {
  /** The first few Bots, for Council’s picture. */
  council: readonly DrawerBot[];
  /** How much of the day has gone, 0 to 1. */
  day: number;
  /** The plan of the Bot last written to; nothing draws the chart icon. */
  glass?: PlanGlance | null;
  status: ConnectionStatus;
  gateName: string | undefined;
  gateSubtitle: string;
  bottomInset: number;
  places: Record<DrawerPlace, () => void>;
  onOpenGate: () => void;
  onStartChat: () => void;
}) {
  const tokens = useTokens();
  return (
    <View style={[styles.foot, { paddingBottom: bottomInset + 16 }]}>
      <View style={styles.places}>
        {PLACES.map(({ place, title }) => {
          const lit = place === 'usage' ? glass : null;
          return (
          <PressableScale
            key={place}
            onPress={async () => {
              await haptics.selection();
              places[place]();
            }}
            accessibilityRole="button"
            accessibilityLabel={lit ? `${title}, ${lit.said}` : title}
            style={styles.place}>
            {place === 'usage' ? (
              <UsageMark glass={lit} />
            ) : place === 'routines' ? (
              <DayMark day={day} />
            ) : place === 'council' ? (
              <CouncilMark bots={council} />
            ) : (
              <View style={[styles.tile, styles.dark]}>
                <Icon name={{ ios: 'slider.horizontal.3', android: 'tune', web: 'tune' }} size={24} color="textPrimary" />
              </View>
            )}
            <Text color="secondary" style={styles.placeName}>
              {title}
            </Text>
          </PressableScale>
          );
        })}
      </View>
      <View style={styles.base}>
        <PressableScale
          onPress={async () => {
            await haptics.selection();
            onOpenGate();
          }}
          accessibilityRole="button"
          accessibilityLabel={`Gate status: ${statusLabel(status)}. ${gateName ?? gateSubtitle}. Open Gate details.`}
          style={styles.pc}>
          <View style={styles.pcName}>
            <PulsingDot color={statusColor(tokens, status)} active={status === 'connecting' || status === 'reconnecting'} />
            <Text numberOfLines={1} style={styles.gate}>
              {gateName ?? 'Gate'}
            </Text>
          </View>
          {status === 'connected' ? null : (
            <Text variant="caption" color="tertiary" numberOfLines={1}>
              {gateSubtitle}
            </Text>
          )}
        </PressableScale>
        <PressableScale
          onPress={async () => {
            await haptics.selection();
            onStartChat();
          }}
          accessibilityRole="button"
          accessibilityLabel="New chat"
          accessibilityHint="Talk to any model, no Bot in between"
          style={[styles.newChat, { backgroundColor: tokens.textPrimary }]}>
          <Icon name={{ ios: 'square.and.pencil', android: 'edit_square', web: 'edit_square' }} size={19} color="textInverse" />
          <Text variant="callout" color="inverse" style={styles.newChatLabel}>
            New chat
          </Text>
        </PressableScale>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  foot: { paddingTop: 10, gap: 18 },
  places: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  // Grown, so Android does not drop the end of a label when the row wraps.
  place: { flexGrow: 1, minWidth: TILE.width, minHeight: 44, alignItems: 'center', gap: 8 },
  tile: { ...TILE, borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  dark: {
    backgroundColor: '#1c1c22',
    ...glow('linear-gradient(180deg, #26262e, #15151a)'),
    boxShadow: 'inset 0px 1px 0px rgba(255, 255, 255, 0.16)',
  },
  placeName: { alignSelf: 'stretch', textAlign: 'center', fontSize: 13.5, lineHeight: 18 },
  base: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pc: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: 'center' },
  pcName: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  gate: { flexShrink: 1, fontFamily: FontFamily.sans, fontSize: 15.5, lineHeight: 21 },
  newChat: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    minHeight: 52,
    borderRadius: 26,
    paddingLeft: 18,
    paddingRight: 22,
  },
  newChatLabel: { fontFamily: FontFamily.sansSemiBold, fontSize: 16, lineHeight: 21 },
});
