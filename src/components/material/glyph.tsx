import Svg, { Path } from 'react-native-svg';
import { Platform, useWindowDimensions } from 'react-native';

import { Icon, type IconName } from '@/components/ui';
import { Palette, type SemanticColor } from '@/constants/tokens';

/** Material's own shapes. Its letters come hollow on Android, and a key to press wants a solid one. */
const SOLID: Record<string, string> = {
  play_arrow: 'M8 5v14l11-7z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
};

/** An icon on a key: play and pause solid, as they are on iOS, and everything else as it is. */
export function Glyph({ name, size, color = 'textPrimary' }: { name: IconName; size: number; color?: SemanticColor | string }) {
  const { fontScale } = useWindowDimensions();
  const solid = Platform.OS === 'ios' ? undefined : SOLID[name.android];
  if (!solid) return <Icon name={name} size={size} color={color} />;
  const side = size * Math.min(Math.max(fontScale || 1, 1), 1.3);
  return (
    <Svg width={side} height={side} viewBox="0 0 24 24">
      <Path d={solid} fill={color in Palette ? Palette[color as SemanticColor] : color} />
    </Svg>
  );
}
