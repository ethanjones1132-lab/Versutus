import { StyleSheet, View } from 'react-native';

import { VersutusMark } from '@/components/brand/versutus-mark';
import { BotAvatar } from '@/components/chat/bot-avatar';
import type { FigureMood } from '@/lib/avatar/figure-motion';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

/** The Bot (the house mark in a direct chat), with its own light when given. */
export function BotFigureAt({ botId, lit, size, mood }: { botId?: string; lit?: string; size: number; mood?: FigureMood }) {
  const figure = botId ? <BotAvatar botId={botId} size={size} mood={mood} /> : <VersutusMark size={size} />;
  if (!lit) return figure;
  return (
    <View style={{ width: size, height: size }}>
      <View
        pointerEvents="none"
        style={[styles.halo, glow(`radial-gradient(circle, ${hexAlpha(lit, 0.46)} 0%, ${hexAlpha(lit, 0)} 68%)`)]}
      />
      {figure}
    </View>
  );
}

const styles = StyleSheet.create({
  halo: { position: 'absolute', top: -26, right: -26, bottom: -26, left: -26 },
});
