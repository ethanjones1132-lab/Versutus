import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, Text, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  withRepeat,
  cancelAnimation,
  Easing,
} from 'react-native-reanimated';
import Svg, { Rect } from 'react-native-svg';
import { useIsFocused } from 'expo-router';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { Icon } from '@/components/ui';
import type { IconName } from '@/components/ui/Icon';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { FontFamily } from '@/constants/tokens';
import { getStageSignals, subscribeStageSignals } from '@/lib/stage/signals';
import { useAppForeground } from '@/hooks/use-app-foreground';
import type { ToolButton, ToolSymbol, ButtonLine } from '@/lib/tools/buttons';
import { KeyFace } from './key-face';
import { PC_TONE } from '@/lib/tools/tones';

const symbol = (ios: IconName['ios'], android: string): IconName => ({ ios, android, web: android });
export const icons: Record<ToolSymbol, IconName> = {
  terminal: symbol('terminal', 'terminal'),
  play: symbol('play.fill', 'play_arrow'),
  check: symbol('checkmark.circle', 'check_circle'),
  branch: symbol('arrow.triangle.branch', 'fork_right'),
  refresh: symbol('arrow.clockwise', 'refresh'),
  spark: symbol('sparkles', 'auto_awesome'),
  folder: symbol('folder', 'folder'),
  bolt: symbol('bolt.fill', 'bolt'),
};
const Edge = Animated.createAnimatedComponent(Rect);
function RunningEdge() {
  const [{ w, h }, set] = useState({ w: 0, h: 0 });
  const moving = useSyncExternalStore(
    subscribeStageSignals,
    () => getStageSignals().moving,
    () => false,
  );
  const focused = useIsFocused(),
    foreground = useAppForeground();
  const phase = useSharedValue(0);
  const length = 2 * (w + h - 8) - 8 * 23 + 2 * Math.PI * 23;
  useEffect(() => {
    if (!moving && focused && foreground) {
      phase.value = 0;
      phase.value = withRepeat(withTiming(1, { duration: 1500, easing: Easing.linear }), -1, false);
    }
    return () => cancelAnimation(phase);
  }, [moving, focused, foreground, phase]);
  const props = useAnimatedProps(() => ({ strokeDashoffset: -length * phase.value }));
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={(e) => set({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {w > 10 && (
        <Svg width={w} height={h}>
          <Edge
            x={2}
            y={2}
            width={w - 4}
            height={h - 4}
            rx={23}
            stroke="#eef2ff"
            strokeWidth={2.5}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={[length * 0.23, length * 0.77]}
            animatedProps={props}
          />
        </Svg>
      )}
    </View>
  );
}
const tones = { good: '#9bf0cb', bad: '#ffb0b0', wait: '#f0d48c', soft: '#e3e6ee' };
export function ButtonKey({
  button: b,
  line,
  running,
  armed,
  editing,
  onPress,
  onEdit,
  owner,
  dim,
  stone: given,
}: {
  button: ToolButton;
  line: ButtonLine | null;
  running?: boolean;
  armed?: boolean;
  editing?: boolean;
  onPress?: () => void;
  onEdit?: () => void;
  owner: string;
  dim?: boolean;
  /** The Bot that does the job, where the button itself does not name one. */
  stone?: { id: string; name: string };
}) {
  const stone = given ?? (b.kind === 'bot' && b.botId ? { id: b.botId, name: owner } : undefined);
  const { tone } = useBotCrest(stone?.id ?? '', stone?.name);
  const { from: light, to: base } = stone ? tone : PC_TONE;
  const reduced = useReducedMotion(),
    large = useWindowDimensions().fontScale >= 1.5;
  const [down, press] = useState(false);
  const motion = useAnimatedStyle(() => ({
    transform: [{ translateY: reduced ? 0 : withTiming(down || running ? 5 : 0, { duration: 130 }) }],
  }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[b.name, owner, line?.text, editing ? 'Edit' : null].filter(Boolean).join(', ')}
      accessibilityActions={onEdit ? [{ name: 'edit', label: 'Edit' }] : []}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'edit') onEdit?.();
      }}
      disabled={!onPress}
      onLongPress={onEdit}
      delayLongPress={480}
      onPress={onPress}
      onPressIn={() => press(true)}
      onPressOut={() => press(false)}
      style={[styles.base, { opacity: dim ? 0.6 : 1, backgroundColor: base + '88' }]}
    >
      <Animated.View
        style={[
          styles.face,
          motion,
          {
            borderColor: armed ? '#ecc271' : light + '55',
            borderTopColor: armed ? '#ffda80' : light + 'b0',
            borderWidth: armed ? 2 : 1,
          },
        ]}
      >
        <KeyFace base={base} light={light} />
        <View style={styles.top}>
          <Icon name={icons[b.symbol] ?? icons.terminal} size={27} color="#ffffff" />
          {editing ? (
            <View style={styles.edit}>
              <Text style={styles.editText}>Edit</Text>
            </View>
          ) : (
            stone && <BotAvatar botId={stone.id} name={stone.name} size={34} animated={false} />
          )}
        </View>
        <Text style={styles.name} numberOfLines={large ? undefined : 3}>
          {b.name || 'New button'}
        </Text>
        {line && (
          // A command's own last line is cut to one; the app's words may wrap.
          <Text
            numberOfLines={large ? undefined : b.showLastLine ? 1 : 2}
            style={[styles.sub, { color: tones[line.tone] }]}>
            {line.text}
          </Text>
        )}
        {running && !reduced && <RunningEdge />}
      </Animated.View>
    </Pressable>
  );
}
const styles = StyleSheet.create({
  base: { borderRadius: 25, paddingBottom: 6, flex: 1, boxShadow: '0 12px 18px -5px #000000a0' },
  face: {
    borderRadius: 25,
    minHeight: 112,
    overflow: 'hidden',
    paddingTop: 13,
    paddingHorizontal: 12,
    paddingBottom: 11,
    flex: 1,
  },
  top: { flexGrow: 1, minHeight: 36, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  edit: { backgroundColor: '#ffffff', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1 },
  editText: { color: '#121118', fontFamily: FontFamily.sansSemiBold, fontSize: 13, lineHeight: 18 },
  name: { color: '#fff', fontFamily: FontFamily.sansSemiBold, fontSize: 14.5, lineHeight: 18 },
  sub: { fontFamily: FontFamily.sans, fontSize: 13, lineHeight: 16, marginTop: 2 },
});
