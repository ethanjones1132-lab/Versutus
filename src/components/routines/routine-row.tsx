import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';

const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const PLUS = { ios: 'plus', android: 'add', web: 'add' } as const;

type RoutineRowProps = {
  itemKey: string;
  name: string;
  line: string;
  paused: boolean;
  /** Up to three Bot ids, separated by newlines. The same Bot twice in a row is one. */
  bots: string;
  first: boolean;
  showRun: boolean;
  disabled: boolean;
  busy: boolean;
  onOpen: (key: string) => void;
  onRun: (key: string) => void;
};

function pile(bots: string): { id: string; left: number; top: number; size: number }[] {
  const ids = bots.split('\n').filter(Boolean).slice(0, 3);
  if (ids.length <= 1) return [{ id: ids[0] ?? 'routine', left: 0, top: 0, size: 44 }];
  const spots = ids.length === 2
    ? [{ left: 0, top: 8 }, { left: 16, top: 8 }]
    : [{ left: 0, top: 0 }, { left: 16, top: 0 }, { left: 8, top: 16 }];
  return ids.map((id, index) => ({ id, size: 28, ...spots[index] }));
}

function RoutineRowInner({
  itemKey,
  name,
  line,
  paused,
  bots,
  first,
  showRun,
  disabled,
  busy,
  onOpen,
  onRun,
}: RoutineRowProps) {
  const tokens = useTokens();
  const figures = pile(bots);
  return (
    <View style={[styles.row, first ? styles.first : { borderTopColor: tokens.border }]}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`${name}. ${line}`}
        onPress={() => onOpen(itemKey)}
        style={styles.main}>
        <View style={[styles.figures, paused ? styles.dim : null]}>
          {figures.map((figure, index) => (
            <View key={`${figure.id}-${index}`} style={[styles.figure, { left: figure.left, top: figure.top }]}>
              <BotAvatar botId={figure.id} name={name} size={figure.size} animated={false} />
            </View>
          ))}
        </View>
        <View style={styles.copy}>
          <Text numberOfLines={2} style={[styles.title, { color: tokens.textPrimary }]}>{name}</Text>
          <Text numberOfLines={2} color="secondary" style={styles.line}>{line}</Text>
        </View>
      </PressableScale>
      {showRun ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={busy ? `Running ${name}` : `Run ${name}`}
          accessibilityState={{ disabled: disabled || busy, busy }}
          disabled={disabled || busy}
          onPress={() => onRun(itemKey)}
          style={[styles.go, { backgroundColor: 'rgba(255, 255, 255, 0.075)' }]}>
          <Icon name={PLAY} size={18} color={disabled ? 'textTertiary' : 'textPrimary'} />
        </PressableScale>
      ) : null}
    </View>
  );
}

export const RoutineRow = memo(RoutineRowInner);

type TemplateRowProps = {
  templateKey: string;
  name: string;
  line: string;
  botId: string;
  first: boolean;
  disabled: boolean;
  onPress: (key: string) => void;
};

function TemplateRowInner({ templateKey, name, line, botId, first, disabled, onPress }: TemplateRowProps) {
  const tokens = useTokens();
  return (
    <View style={[styles.suggest, first ? styles.first : { borderTopColor: tokens.border }]}>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`${name}. ${line}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => onPress(templateKey)}
        style={styles.main}>
        <View style={styles.figures}>
          <BotAvatar botId={botId} name={name} size={44} animated={false} />
        </View>
        <View style={styles.copy}>
          <Text numberOfLines={2} style={[styles.title, { color: tokens.textPrimary }]}>{name}</Text>
          <Text numberOfLines={2} color="secondary" style={styles.line}>{line}</Text>
        </View>
      </PressableScale>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`Start ${name}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => onPress(templateKey)}
        style={[styles.go, { backgroundColor: 'rgba(255, 255, 255, 0.075)' }]}>
        <Icon name={PLUS} size={18} color={disabled ? 'textTertiary' : 'textPrimary'} />
      </PressableScale>
    </View>
  );
}

export const TemplateRow = memo(TemplateRowInner);

const styles = StyleSheet.create({
  row: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderTopWidth: 1,
  },
  suggest: {
    minHeight: 78,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderTopWidth: 1,
  },
  first: {
    borderTopWidth: 0,
  },
  main: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    minHeight: 72,
  },
  figures: {
    width: 44,
    height: 44,
  },
  figure: {
    position: 'absolute',
  },
  dim: {
    opacity: 0.6,
  },
  copy: {
    flexGrow: 1,
    flexShrink: 1,
  },
  title: {
    flexGrow: 1,
    fontFamily: FontFamily.sans,
    fontSize: 16.5,
    lineHeight: 22,
  },
  line: {
    flexGrow: 1,
    fontSize: 14,
    lineHeight: 18,
    marginTop: 2,
  },
  go: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
