import type { ButtonProps } from './types';

/**
 * Pure decision helpers for the SwiftUI-backed kit Button (`Button.ios.tsx`).
 * They translate the shared cross-platform prop type onto the modifiers the
 * installed @expo/ui SDK 57 actually ships, and they live here — with zero
 * @expo/ui imports — so jest can pin every translation without touching a
 * native binding. The .ios.tsx component owns no state decisions of its own;
 * it only renders what these helpers pick.
 */

/** SwiftUI's `.controlSize(_:)` values the kit maps onto. */
export type IosControlSize = 'small' | 'large';

/**
 * Maps the shared size onto SwiftUI's control size. An omitted size is the
 * base Button's `md`, which renders large; `sm` renders small so an EmptyState
 * action or an inline card control keeps its compact shape on iOS too.
 */
export function controlSizeFor(size?: ButtonProps['size']): IosControlSize {
  return size === 'sm' ? 'small' : 'large';
}

/**
 * The spoken `.accessibilityValue(_:)` carrying the state the base Button
 * reports through `accessibilityState`. SwiftUI's `Button` has no expanded or
 * busy modifiers, so a value is the equivalent announcement. `selected` has a
 * real trait of its own, so only its false half needs a value ("not
 * selected"), mirroring what React Native announces for `selected: false`.
 *
 * Returns null when no state was passed, so a plain action button announces
 * nothing new.
 */
export function accessibilityValueFor({
  busy,
  expanded,
  selected,
}: Pick<ButtonProps, 'busy' | 'expanded' | 'selected'>): string | null {
  if (busy === true) return 'busy';
  if (expanded !== undefined) return expanded ? 'expanded' : 'collapsed';
  if (selected === false) return 'not selected';
  return null;
}

/**
 * `selected` maps onto SwiftUI's own `isSelected` accessibility trait, the
 * exact counterpart of React Native's selected state.
 */
export function selectedTraitFor(selected?: boolean): boolean {
  return selected === true;
}
