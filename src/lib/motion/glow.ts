import { Platform, type ViewStyle } from 'react-native';

/**
 * A gradient the phone's own renderer draws. An SVG one is painted in software
 * on the main thread, which held a scroll up each time a card came into view.
 */
export const glow = (gradient: string): ViewStyle =>
  Platform.OS === 'web'
    ? ({ backgroundImage: gradient } as ViewStyle)
    : { experimental_backgroundImage: gradient };
