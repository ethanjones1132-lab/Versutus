import {
  StyleSheet,
  View,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { Radius, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { haptics } from '@/lib/haptics';

import { Icon, type IconName } from './Icon';
import { PressableScale } from './PressableScale';
import { Text } from './Text';

export type ListRowProps = {
  title: string;
  subtitle?: string;
  /**
   * A third, quietest line under the title — the static explanation a grouped
   * settings row carries beneath a live value (S4c). `subtitle` stays the
   * one-line value a peer row reads; `detail` says what the row is for, and is
   * allowed to wrap to two lines.
   */
  detail?: string;
  /** Leading glyph; rendered inside a chip halo. */
  icon?: IconName;
  /** Leading status dot color (semantic key or raw). Overrides icon halo when set. */
  statusColor?: string;
  /** Fully custom leading element (e.g. a generated avatar). Overrides icon/statusColor when set. */
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  /**
   * The tap. It receives the press event because a row is also a `Link asChild`
   * target: expo-router's injected handler reads the click (`button`,
   * `defaultPrevented`, `currentTarget`) on web before it navigates, so it must
   * be handed one. Callers that ignore it are unchanged.
   */
  onPress?: (event: GestureResponderEvent) => void;
  /**
   * Long-press action, independent of onPress — this is how a row can carry
   * a secondary surface (e.g. a Bot detail sheet) while the tap keeps its
   * primary meaning, and how an otherwise-disabled row (unroutable Bot)
   * still responds to touch.
   */
  onLongPress?: () => void;
  /** Show a trailing chevron. Default true when onPress is set. */
  chevron?: boolean;
  /**
   * What a screen reader reads for this row, when the row must say more than it
   * draws. The row announces the string it draws — one clipped `subtitle`
   * line — so a caller that composed that line to a budget (the Scorecards
   * card's) would drop the same facts from the announcement as from the
   * pixels. Hand this a whole sentence and it is used verbatim; leave it
   * undefined and the label is the one derived from `title` and `subtitle`,
   * exactly as every caller before it announced.
   */
  accessibilityLabel?: string;
  /** Screen-reader hint naming what the tap does next (e.g. a confirmation). */
  accessibilityHint?: string;
  /** Selected state announced to screen readers when defined (e.g. a picked backend). */
  selected?: boolean;
  /**
   * `danger` for the one row that ends something (Disconnect): its glyph and
   * title wear the failure red, so it never reads like its quiet neighbours.
   */
  tone?: 'default' | 'danger';
  /** Quietens a row that cannot be opened just now, without fading its words below reading. */
  muted?: boolean;
  /** Lines the subtitle may take; one unless it has to be read whole. */
  subtitleLines?: number;
  style?: StyleProp<ViewStyle>;
};

/** Compact settings/list row with optional leading glyph and trailing accessory. */
export function ListRow({
  title,
  subtitle,
  detail,
  icon,
  statusColor,
  leading,
  trailing,
  onPress,
  onLongPress,
  chevron,
  tone = 'default',
  muted = false,
  subtitleLines = 1,
  accessibilityLabel,
  accessibilityHint,
  selected,
  style,
}: ListRowProps) {
  const tokens = useTokens();
  const showChevron = chevron ?? !!onPress;
  const interactive = !!onPress || !!onLongPress;

  const handlePress = async (event: GestureResponderEvent) => {
    // The haptic is started here and awaited once the caller has run: a press
    // event is only live while its gesture is being dispatched. On web the
    // `Link asChild` handler reads `button`/`currentTarget` and calls
    // `preventDefault()`, none of which survive an `await` — and this row used
    // to call `onPress` with no event at all, so such a row navigated nowhere.
    const haptic = haptics.selection();
    onPress?.(event);
    await haptic;
  };

  const handleLongPress = async () => {
    await haptics.selection();
    onLongPress?.();
  };

  return (
    <PressableScale
      onPress={onPress ? handlePress : undefined}
      onLongPress={onLongPress ? handleLongPress : undefined}
      disabled={!interactive}
      accessibilityRole={interactive ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ ...(selected !== undefined ? { selected } : null) }}
      style={[styles.row, style]}>
      {leading ? (
        leading
      ) : statusColor ? (
        <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
      ) : icon ? (
        // A rounded tile, not a halo: the glyph sits in a small lit square the
        // way a well-made settings list sets its icons.
        <View style={[styles.iconTile, { backgroundColor: tokens.backgroundRaised }]}>
          {tone === 'danger' ? (
            <Icon name={icon} size={16} color="statusDisconnected" />
          ) : (
            <Icon name={icon} size={16} color={muted ? 'textTertiary' : 'accent'} />
          )}
        </View>
      ) : null}
      <View style={styles.titles}>
        <Text
          variant="body"
          numberOfLines={2}
          style={[
            styles.title,
            tone === 'danger' ? { color: tokens.statusDisconnected } : null,
            muted ? { color: tokens.textTertiary } : null,
          ]}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="caption" color={muted ? 'tertiary' : 'secondary'} numberOfLines={subtitleLines}>
            {subtitle}
          </Text>
        ) : null}
        {detail ? (
          <Text variant="caption" color="tertiary" numberOfLines={3}>
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing}
      {showChevron ? (
        <Icon
          name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }}
          size={14}
          color={tokens.textTertiary}
        />
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three - 4,
    paddingVertical: Spacing.two + 3,
    paddingHorizontal: Spacing.two,
    minHeight: 52,
    borderRadius: Radius.md,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginHorizontal: Spacing.two + 4,
  },
  iconTile: {
    width: 32,
    height: 32,
    borderRadius: Radius.sm + 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titles: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    letterSpacing: -0.1,
  },
});
