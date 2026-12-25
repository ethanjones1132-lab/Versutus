import { Platform, type TextStyle } from 'react-native';

/** Web draws its own focus ring inside a drawn pill; the pill's edge says it instead. */
export const BARE_FIELD_ON_WEB = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null;
