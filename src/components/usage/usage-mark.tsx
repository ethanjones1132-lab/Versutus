import { Platform } from 'react-native';

import { Icon } from '@/components/ui';
import { WebSymbol } from '@/components/ui/WebSymbol';

const IOS = {
  bell: 'bell',
  warn: 'exclamationmark.triangle',
  copy: 'doc.on.doc',
  term: 'terminal',
  chevronRight: 'chevron.right',
} as const;

const ANDROID = {
  bell: 'notifications',
  warn: 'warning',
  copy: 'content_copy',
  term: 'terminal',
  chevronRight: 'chevron_right',
} as const;

/** A mark this feature draws. On the web the name is a real glyph, not the gear fallback. */
export function UsageMark({
  name,
  size = 18,
  color = '#F4F1EA',
}: {
  name: keyof typeof IOS;
  size?: number;
  color?: string;
}) {
  if (Platform.OS === 'web') return <WebSymbol name={name} size={size} color={color} />;
  return <Icon name={{ ios: IOS[name], android: ANDROID[name], web: name }} size={size} color={color} />;
}
