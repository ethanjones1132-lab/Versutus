import { Button as SwiftButton, Host } from '@expo/ui/swift-ui';
import {
  accessibilityAddTraits,
  accessibilityHint,
  accessibilityValue,
  buttonStyle,
  controlSize,
  disabled,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { StyleSheet, View } from 'react-native';

import { useTokens } from '@/hooks/use-tokens';

import { accessibilityValueFor, controlSizeFor, selectedTraitFor } from './button-ios';
import type { ButtonProps } from './types';

// Platform contract, kept honest instead of silent: the SwiftUI-backed button
// forwards size (controlSize), accessibilityHint, busy/expanded (a spoken
// accessibilityValue) and selected (SwiftUI's isSelected trait) behind the
// same shared prop type as the base Button. The one shared prop with no
// SwiftUI counterpart is the replaced label itself — callers already swap it
// ("Send" -> "Round running…"), so the busy half only adds the state.

export function Button({
  label,
  onPress,
  variant = 'primary',
  size,
  disabled: isDisabled,
  style,
  colors,
  accessibilityHint: hint,
  expanded,
  busy,
  selected,
}: ButtonProps) {
  const tokens = useTokens();

  const swiftStyle =
    variant === 'primary'
      ? 'glassProminent'
      : variant === 'secondary'
        ? 'glass'
        : variant === 'ghost'
          ? 'plain'
          : 'bordered';

  const accentTint = variant === 'destructive' ? tokens.statusDisconnected : tokens.accentWarm;
  const stateValue = accessibilityValueFor({ busy, expanded, selected });

  return (
    <View style={[styles.host, style]}>
      <Host matchContents={{ horizontal: true, vertical: true }}>
        <SwiftButton
          label={label}
          onPress={onPress}
          role={variant === 'destructive' ? 'destructive' : 'default'}
          modifiers={[
            buttonStyle(swiftStyle),
            controlSize(controlSizeFor(size)),
            tint(colors?.fill ?? accentTint),
            disabled(!!isDisabled),
            ...(hint ? [accessibilityHint(hint)] : []),
            ...(selectedTraitFor(selected) ? [accessibilityAddTraits(['isSelected'])] : []),
            ...(stateValue ? [accessibilityValue(stateValue)] : []),
          ]}
        />
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    alignSelf: 'stretch',
  },
});
