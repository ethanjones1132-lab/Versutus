import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { Text } from '@/components/ui';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { TopLight } from './top-light';
import { useFrontBot } from './use-front-bot';

const triangle = [
  [50, 32, 50],
  [22, 80, 42],
  [78, 80, 42],
];
const chain = [
  [18, 40, 40],
  [50, 78, 40],
  [82, 44, 40],
];

export function BotTools({ council, workflows }: { council?: () => void; workflows: () => void }) {
  const roster = useBotRoster();
  const { activeGateway } = useGateway();
  const bots =
    roster.gatewayId === activeGateway?.id ? roster.bots.filter((b) => b.routable).slice(0, 3) : [];
  const stacked = useWindowDimensions().fontScale >= 1.5;
  const { front, tone } = useFrontBot();
  const second = bots.find((b) => b.id !== front?.id);
  const other = useBotCrest(second?.id ?? front?.id ?? '', second?.displayName ?? front?.displayName);
  function tile(title: string, caption: string, open: () => void, sequence: boolean) {
    return (
      <Pressable
        accessibilityRole="button"
        onPress={open}
        style={({ pressed }) => [styles.tile, !stacked && { flex: 1 }, pressed && styles.pressed]}
      >
        <TopLight color={sequence && front ? other.tone.to : tone.to} strength={0.6} above={4} reachX={90} reachY={62} />
        <View
          style={styles.art}
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <Svg viewBox="0 0 172 112" preserveAspectRatio="none" width="100%" height={112}>
            <Defs>
              <LinearGradient id="link">
                <Stop stopColor="#f59ab4" />
                <Stop offset=".5" stopColor="#62b6f2" />
                <Stop offset="1" stopColor="#f190c8" />
              </LinearGradient>
            </Defs>
            {sequence ? (
              <Path
                d="M31 40C64 40 56 84 86 78S116 36 141 44"
                fill="none"
                stroke="url(#link)"
                strokeWidth={3.5}
              />
            ) : (
              <Path d="M86 32L38 80H134Z" fill="none" stroke="#fff" strokeOpacity={0.28} strokeWidth={1.5} />
            )}
          </Svg>
          {(sequence ? chain : triangle).map(([x, y, size], i) => {
            const bot = bots[sequence ? 2 - i : i];
            return (
              <View
                key={i}
                style={{ position: 'absolute', left: `${x}%`, marginLeft: -size / 2, top: y - size / 2 }}
              >
                <BotAvatar
                  botId={bot?.id ?? `tools-${i}`}
                  name={bot?.displayName ?? 'Bot'}
                  size={size}
                  animated={false}
                />
              </View>
            );
          })}
        </View>
        <Text variant="headline" style={{ fontSize: 17 }}>
          {title}
        </Text>
        <Text color="secondary" style={{ marginTop: 4 }}>
          {caption}
        </Text>
      </Pressable>
    );
  }
  return (
    <View style={{ gap: 10, marginTop: 24 }}>
      <Text variant="title" style={{ fontSize: 26 }}>
        With your Bots
      </Text>
      <View style={{ flexDirection: stacked ? 'column' : 'row', gap: 10 }}>
        {council && tile('Council', 'One question, every Bot’s answer', council, false)}
        {tile('Workflows', 'Bots pass a job along', workflows, true)}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  tile: {
    minWidth: 0,
    overflow: 'hidden',
    borderRadius: 25,
    paddingHorizontal: 15,
    paddingBottom: 16,
    borderColor: '#ffffff18',
    borderWidth: 1,
    backgroundColor: '#ffffff0c',
  },
  art: { marginHorizontal: -12, height: 116, maxWidth: 196, width: '115%', alignSelf: 'center' },
  pressed: { backgroundColor: '#ffffff1a' },
});
