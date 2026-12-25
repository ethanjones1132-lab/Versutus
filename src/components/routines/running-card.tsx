import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Palette } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import type { AutomationRun } from '@/lib/routines/automation-types';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

const PAUSE = { ios: 'pause.fill', android: 'pause', web: 'pause' } as const;
const PLAY = { ios: 'play.fill', android: 'play_arrow', web: 'play_arrow' } as const;
const STOP = { ios: 'stop.fill', android: 'stop', web: 'stop' } as const;

type RunningCardProps = {
  run: AutomationRun;
  botName?: string;
  disabled: boolean;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onStop: (id: string) => void;
};

export function runningWords(run: AutomationRun, botName?: string): string {
  if (run.status === 'pausing') return 'Pausing after this step';
  if (run.status === 'stopping') return 'Stopping';
  if (run.status === 'paused') return 'Paused';
  const total = Math.max(run.steps.length, 1);
  const current = run.steps.findIndex((step) => step.status === 'running');
  const done = run.steps.filter((step) => step.status === 'done').length;
  const step = current >= 0 ? current + 1 : Math.min(total, done + 1);
  return botName ? `Step ${step} of ${total}, ${botName}` : `Step ${step} of ${total}`;
}

function sameCard(prev: RunningCardProps, next: RunningCardProps): boolean {
  if (prev.disabled !== next.disabled || prev.botName !== next.botName) return false;
  if (prev.onPause !== next.onPause || prev.onResume !== next.onResume || prev.onStop !== next.onStop) return false;
  if (prev.run.id !== next.run.id || prev.run.status !== next.run.status || prev.run.name !== next.run.name) return false;
  if (prev.run.steps.length !== next.run.steps.length) return false;
  return prev.run.steps.every((step, index) => step.status === next.run.steps[index]?.status && step.botId === next.run.steps[index]?.botId);
}

function RunningCardInner({ run, botName, disabled, onPause, onResume, onStop }: RunningCardProps) {
  const tokens = useTokens();
  const working = run.steps.find((step) => step.status === 'running') ?? run.steps.find((step) => step.botId);
  const crest = useBotCrest(working?.botId ?? run.id, botName ?? run.name);
  const paused = run.status === 'paused';
  return (
    <View
      style={[
        styles.card,
        glow(
          `radial-gradient(110% 150% at 20% 0%, ${hexAlpha(crest.tone.to, 1)}, ${hexAlpha(crest.tone.to, 0.25)} 80%), #101014`,
        ),
        { borderTopColor: hexAlpha(crest.tone.from, 0.55) },
      ]}>
      <View style={styles.row}>
        <View style={styles.copy}>
          <Text numberOfLines={2} style={[styles.title, { color: tokens.textPrimary }]}>{run.name}</Text>
          <Text numberOfLines={2} color="secondary" style={styles.line}>{runningWords(run, botName)}</Text>
        </View>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={paused ? `Resume ${run.name}` : `Pause ${run.name} after this step`}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => (paused ? onResume(run.id) : onPause(run.id))}
          style={styles.go}>
          <Icon name={paused ? PLAY : PAUSE} size={18} color={disabled ? 'textTertiary' : 'textPrimary'} />
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`Stop ${run.name}`}
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={() => onStop(run.id)}
          style={styles.go}>
          <Icon name={STOP} size={16} color={disabled ? 'textTertiary' : 'textPrimary'} />
        </PressableScale>
      </View>
      {run.steps.length > 0 ? (
        <View style={styles.bars}>
          {run.steps.map((step) => (
            <View
              key={step.id}
              style={[
                styles.bar,
                {
                  backgroundColor: step.status === 'done'
                    ? crest.tone.from
                    : step.status === 'running'
                      ? hexAlpha(crest.tone.from, 0.5)
                      : 'rgba(255, 255, 255, 0.14)',
                },
              ]}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

export const RunningCard = memo(RunningCardInner, sameCard);

const styles = StyleSheet.create({
  card: {
    marginHorizontal: -10,
    marginTop: 4,
    borderRadius: 28,
    overflow: 'hidden',
    paddingTop: 16,
    paddingRight: 14,
    paddingBottom: 16,
    paddingLeft: 16,
    borderTopWidth: 1,
    backgroundColor: Palette.backgroundInset,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  copy: {
    flexGrow: 1,
    flexShrink: 1,
  },
  title: {
    flexGrow: 1,
    fontFamily: FontFamily.sansSemiBold,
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
    backgroundColor: 'rgba(255, 255, 255, 0.075)',
  },
  bars: {
    flexDirection: 'row',
    gap: 5,
    marginTop: 14,
  },
  bar: {
    flexGrow: 1,
    height: 4,
    borderRadius: 2,
  },
});
