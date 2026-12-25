import { memo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { BotAvatar } from '@/components/chat/bot-avatar';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { strandLayout } from '@/lib/routines/strand';

type BotStrandProps = {
  bots: readonly string[];
  width: number;
};

function sameStrand(prev: BotStrandProps, next: BotStrandProps): boolean {
  return prev.width === next.width && prev.bots.join('\n') === next.bots.join('\n');
}

/**
 * The Bots of one routine, on a short curve. The stroke is a few pixels, so a
 * small SVG gradient is the line between them. The room's light is the stage,
 * not this stroke.
 */
function BotStrandInner({ bots, width }: BotStrandProps) {
  const laid = strandLayout({ bots, width });
  const first = laid.figures[0]?.id ?? 'strand';
  const second = laid.figures[1]?.id ?? first;
  const third = laid.figures[2]?.id ?? second;
  const start = useBotCrest(first);
  const middle = useBotCrest(second);
  const end = useBotCrest(third);
  const figures = laid.figures.map((figure) => (
    <View
      key={`${figure.id}-${figure.x}`}
      style={[styles.figure, { left: figure.x, top: figure.y, width: figure.size, height: figure.size }]}>
      <BotAvatar botId={figure.id} size={figure.size} animated={false} />
    </View>
  ));
  const line = laid.path ? (
    <Svg width={laid.width} height={laid.height} style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id="routine-strand" x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={start.tone.from} />
          <Stop offset="0.5" stopColor={middle.tone.from} />
          <Stop offset="1" stopColor={end.tone.from} />
        </LinearGradient>
      </Defs>
      <Path
        d={laid.path}
        fill="none"
        stroke="url(#routine-strand)"
        strokeWidth={4}
        strokeLinecap="round"
      />
    </Svg>
  ) : null;
  const body = (
    <View style={{ width: laid.width, height: laid.height }}>
      {line}
      {figures}
    </View>
  );
  if (!laid.scroll) {
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.hold, { height: laid.height }]}>
        {body}
      </View>
    );
  }
  return (
    <ScrollView
      horizontal
      nestedScrollEnabled
      showsHorizontalScrollIndicator={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.hold, { height: laid.height }]}
      contentContainerStyle={{ width: laid.width, height: laid.height }}>
      {body}
    </ScrollView>
  );
}

export const BotStrand = memo(BotStrandInner, sameStrand);

const styles = StyleSheet.create({
  hold: {
    marginTop: 6,
    marginBottom: 2,
  },
  figure: {
    position: 'absolute',
  },
});
