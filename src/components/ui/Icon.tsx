import { SymbolView } from 'expo-symbols';
import { Platform, useWindowDimensions } from 'react-native';
import type { SFSymbol } from 'sf-symbols-typescript';

import { Palette, type SemanticColor } from '@/constants/tokens';

export type IconName = {
  ios: SFSymbol;
  android: string;
  web: string;
};

export type IconProps = {
  name: IconName;
  size?: number;
  /** Semantic palette key, or a raw color string. */
  color?: SemanticColor | string;
  weight?: React.ComponentProps<typeof SymbolView>['weight'];
  style?: React.ComponentProps<typeof SymbolView>['style'];
};

/** Cross-platform native symbol (SF Symbols on iOS, Material Symbols elsewhere). */
export function Icon({ name, size = 20, color = 'textPrimary', weight, style }: IconProps) {
  const { fontScale } = useWindowDimensions();
  // Off iOS a symbol is a letter, which the phone's text size grows inside a box
  // that stays put, cutting its edges off. Ask for less, and it lands on size.
  const letter = Platform.OS === 'ios' || !fontScale ? size : size / fontScale;
  const tintColor = color in Palette ? Palette[color as SemanticColor] : color;

  return (
    <SymbolView
      name={name as React.ComponentProps<typeof SymbolView>['name']}
      size={letter}
      tintColor={tintColor}
      weight={weight}
      style={letter === size ? style : [{ width: size, height: size }, style]}
    />
  );
}
