import { View, StyleSheet, type ViewStyle } from 'react-native';
export function KeyFace({ base, light }: { base: string; light: string }) {
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: base,
          backgroundImage:
            'radial-gradient(100% 68% at 25% 0%, ' +
            light +
            '66, transparent), linear-gradient(168deg,transparent,#11121899)',
        } as ViewStyle,
      ]}
    />
  );
}
