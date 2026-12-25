import { useEffect, useState, useSyncExternalStore } from 'react';
import { Pressable, Text, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  useAnimatedProps,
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
import { KEY_CAP } from '@/lib/material/key-shader';
import { PC_TONE, SYMBOL_TONES } from '@/lib/tools/tones';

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
  const length = 2 * (w + h - 4) - 8 * KEY_CAP.radius + 2 * Math.PI * KEY_CAP.radius;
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
      style={styles.edge}
      onLayout={(e) => set({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {w > 10 && (
        <Svg width={w} height={h}>
          <Edge
            x={1}
            y={1}
            width={w - 2}
            height={h - 2}
            rx={KEY_CAP.radius}
            stroke="#eef2ff"
            strokeWidth={2}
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
const tones = { good: '#9bf0cb', bad: '#ffb0b0', wait: '#f0d48c', soft: '#a9acb8' };
/** Waiting for the second tap. */
const ARMED = { from: '#FFD27A', to: '#8A5A12' };
export function ButtonKey({
  button: b,
  line,
  drawn = line?.text,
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
  /** The line as the key writes it, where that is shorter than what it says. */
  drawn?: string;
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
  const { from: light, to: base } = armed ? ARMED : stone ? tone : (SYMBOL_TONES[b.symbol] ?? PC_TONE);
  const reduced = useReducedMotion(),
    large = useWindowDimensions().fontScale >= 1.5;
  const [held, press] = useState(false);
  const down = held || !!running;
  // Before it has ever run, a key says what it does.
  const sub = line ? { text: drawn, color: tones[line.tone] } : { text: b.kind === 'command' ? b.command : owner, color: tones.soft };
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
      style={[styles.key, { opacity: dim ? 0.6 : 1 }]}
    >
      <KeyFace base={base} light={light} on={armed || running ? 1.5 : 1} down={down} />
      <View style={[styles.words, down && styles.wordsDown]}>
        <View style={styles.top}>
          {stone ? (
            <BotAvatar botId={stone.id} name={stone.name} size={26} animated={false} />
          ) : (
            <Icon name={icons[b.symbol] ?? icons.terminal} size={22} color={light} />
          )}
          {editing ? (
            <View style={styles.edit}>
              <Text style={styles.editText}>Edit</Text>
            </View>
          ) : null}
        </View>
        <Text style={styles.name} numberOfLines={large ? undefined : 2}>
          {b.name || 'New button'}
        </Text>
        {sub.text ? (
          <Text numberOfLines={large ? undefined : 1} style={[styles.sub, { color: sub.color }]}>
            {sub.text}
          </Text>
        ) : null}
      </View>
      {running && !reduced && <RunningEdge />}
    </Pressable>
  );
}

/** The last key, unlit: a place for one more. */
export function NewKey({ onPress }: { onPress: () => void }) {
  const [down, press] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="New button"
      onPress={onPress}
      onPressIn={() => press(true)}
      onPressOut={() => press(false)}
      style={styles.key}
    >
      <KeyFace base="#333344" light="#777788" on={0} down={down} />
      <View style={[styles.words, down && styles.wordsDown]}>
        <View style={styles.top}>
          <Icon name={{ ios: 'plus', android: 'add', web: 'add' }} size={24} color="#d9dbe6" />
        </View>
        <Text style={styles.name}>New button</Text>
        <Text style={[styles.sub, { color: tones.soft }]}>Command or ask</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The picture's own margin holds the key's light, so neighbours may touch.
  key: { flex: 1, minHeight: 138 },
  words: { flex: 1, paddingTop: 27, paddingLeft: 33, paddingRight: 25, paddingBottom: 36 },
  wordsDown: { transform: [{ translateY: 3.5 }] },
  top: { minHeight: 29, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  edge: { position: 'absolute', left: KEY_CAP.side, right: KEY_CAP.side, top: KEY_CAP.top + 3.5, bottom: KEY_CAP.bottom - 3.5 },
  edit: { backgroundColor: '#ffffff', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 1 },
  editText: { color: '#121118', fontFamily: FontFamily.sansSemiBold, fontSize: 13, lineHeight: 18 },
  name: { color: '#fff', fontFamily: FontFamily.sansSemiBold, fontSize: 15.5, lineHeight: 19 },
  sub: { fontFamily: FontFamily.sans, fontSize: 13.5, lineHeight: 18 },
});
