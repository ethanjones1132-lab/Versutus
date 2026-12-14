// Self-check fixture for the worklet scan in scripts/verify-config.mts.
//
// The scan proves its extractor works by finding the cross-module worklet call
// in this file before it reads src/. It is never imported by the app. It lives
// under the repo so babel-preset-expo resolves for it exactly as it does for
// app sources.
import { useAnimatedStyle } from 'react-native-reanimated';

import { shiftOpacity } from './worklet-call-helper';

export function useSelfCheckStyle(value: number) {
  return useAnimatedStyle(() => {
    const opacity = shiftOpacity(value);
    return { opacity };
  });
}
