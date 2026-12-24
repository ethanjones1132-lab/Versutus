import type { ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View, type TextStyle } from 'react-native';
import { Icon, Text } from '@/components/ui';
import type { IconName } from '@/components/ui/Icon';
import { FontFamily } from '@/constants/tokens';
import { haptics } from '@/lib/haptics';
import { hexAlpha } from '@/lib/stage/composer-light';

/** How far a Tools sheet's content keeps from the sheet's edges. */
export const SHEET_PAD = 18;
const BLEED = 18;
const INK = '#121118';

/** The one large button of a sheet: filled with its colour, or a quiet step up. */
export function BigButton({
  label,
  onPress,
  tone,
  variant = tone ? 'go' : 'soft',
  disabled,
  busy,
  icon,
  grow,
}: {
  label: string;
  onPress: () => void;
  /** The colour a `go` button is filled with. */
  tone?: string;
  /** `status` says what is going on in the button's place, so it is never dimmed. */
  variant?: 'go' | 'soft' | 'danger' | 'status';
  disabled?: boolean;
  busy?: boolean;
  icon?: IconName;
  /** Share a row evenly with its neighbour. */
  grow?: boolean;
}) {
  const ink = variant === 'go' ? INK : variant === 'danger' ? '#EE8686' : '#F5F7FA';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled || !!busy, busy: !!busy }}
      disabled={disabled || busy}
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [
        styles.big,
        grow && styles.grow,
        variant === 'go' && { backgroundColor: tone },
        (variant === 'soft' || variant === 'status') && styles.soft,
        (disabled || busy) && variant !== 'status' && styles.off,
        pressed && styles.pressed,
      ]}
    >
      {icon ? <Icon name={icon} size={19} color={ink} /> : null}
      <Text style={[styles.bigLabel, { color: ink }, variant === 'danger' && styles.dangerLabel]}>
        {label}
      </Text>
    </Pressable>
  );
}

export function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <Text variant="callout" color="secondary" style={styles.label}>
      {children}
    </Text>
  );
}

/** A sideways row that scrolls to its sheet's edges. */
export function ChipRow({ children, radios }: { children: ReactNode; radios?: boolean }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      accessibilityRole={radios ? 'radiogroup' : undefined}
      style={styles.row}
      contentContainerStyle={styles.rowContent}
    >
      {children}
    </ScrollView>
  );
}

export function ChoiceChip({
  label,
  selected,
  onPress,
  tone,
  role = 'button',
  icon,
  accessibilityLabel,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  tone: string;
  role?: 'button' | 'radio';
  /** Draws the symbol alone; `label` still names it. */
  icon?: IconName;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={role === 'radio' ? { checked: !!selected } : { selected: !!selected }}
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      style={[
        styles.chip,
        icon && styles.symbol,
        selected && { backgroundColor: hexAlpha(tone, 0.2), borderColor: hexAlpha(tone, 0.7) },
      ]}
    >
      {icon ? (
        <Icon name={icon} size={21} color={selected ? 'textPrimary' : 'textSecondary'} />
      ) : (
        <Text color={selected ? 'primary' : 'secondary'} style={styles.chipLabel}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Segments<T extends string>({
  options,
  selected,
  onSelect,
}: {
  options: { key: T; label: string }[];
  selected: T;
  onSelect: (key: T) => void;
}) {
  return (
    <View style={styles.track}>
      {options.map((option) => {
        const on = option.key === selected;
        return (
          <Pressable
            key={option.key}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            accessibilityState={{ selected: on }}
            onPress={async () => {
              await haptics.selection();
              onSelect(option.key);
            }}
            style={[styles.segment, on && styles.segmentOn]}
          >
            <Text color={on ? 'primary' : 'secondary'} style={[styles.chipLabel, on && styles.segmentLabel]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** The fields of a Tools sheet. */
export const field = {
  borderRadius: 16,
  borderWidth: 0,
  backgroundColor: '#ffffff0f',
  minHeight: 48,
  paddingVertical: 12,
} as const;

/** A field of several lines: two to start with, growing to about six. */
export const fieldLines = {
  ...field,
  minHeight: 76,
  maxHeight: 156,
  textAlignVertical: 'top',
  // A browser's text box does not grow with its words unless it is told to.
  ...(Platform.OS === 'web' ? ({ fieldSizing: 'content' } as TextStyle) : null),
} as const;

const styles = StyleSheet.create({
  big: {
    minHeight: 54,
    borderRadius: 20,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  grow: { flexGrow: 1, flexBasis: 0, minWidth: 130 },
  soft: { backgroundColor: '#ffffff12' },
  off: { opacity: 0.4 },
  pressed: { opacity: 0.8 },
  bigLabel: {
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 16.5,
    lineHeight: 21,
    textAlign: 'center',
    flexShrink: 1,
  },
  dangerLabel: { fontFamily: FontFamily.sans },
  label: { fontSize: 14, marginTop: 15, marginBottom: 7, marginHorizontal: 2 },
  row: { flexGrow: 0, flexShrink: 0, marginHorizontal: -BLEED },
  rowContent: { gap: 8, paddingHorizontal: BLEED, paddingVertical: 2 },
  chip: {
    minWidth: 46,
    minHeight: 46,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: 'transparent',
    backgroundColor: '#ffffff0f',
    alignItems: 'center',
    justifyContent: 'center',
  },
  symbol: { width: 46, paddingHorizontal: 0 },
  chipLabel: { fontSize: 14.5, lineHeight: 20 },
  track: { flexDirection: 'row', flexWrap: 'wrap', gap: 2, padding: 4, borderRadius: 20, backgroundColor: '#0c0c0f' },
  segment: {
    flexGrow: 1,
    flexBasis: 0,
    minWidth: 90,
    minHeight: 44,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOn: { backgroundColor: '#ffffff1f' },
  segmentLabel: { fontFamily: FontFamily.sansSemiBold },
});
