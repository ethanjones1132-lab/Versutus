import { ReactNode, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Keyboard,
  Platform,
  Modal,
  PanResponder,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { GlassSurface } from './GlassSurface';
import { Icon } from './Icon';
import { PressableScale } from './PressableScale';
import { SheetFooter } from './SheetFooter';
import { Text } from './Text';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Motion, Palette, Radius } from '@/constants/tokens';
import { sentenceCase } from '@/lib/copy/sentence-case';
import { haptics } from '@/lib/haptics';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';
import {
  edgeSheetFrame,
  sheetAnchoredEdgeMargin,
  keyboardCover,
  sheetContentPaddingBottom,
  sheetMaxHeight,
  sheetMaxWidth,
} from '@/lib/motion/sheet-height';
import {
  SHEET_SWIPE,
  sheetSwipeOffset,
  sheetSwipeShouldDismiss,
  sheetSwipeVelocity,
} from '@/lib/motion/sheet-swipe';

function subscribeKeyboardHeight(onChange: () => void) {
  const show = Keyboard.addListener('keyboardDidShow', onChange);
  const hide = Keyboard.addListener('keyboardDidHide', onChange);
  const frame = Keyboard.addListener('keyboardDidChangeFrame', onChange);
  return () => {
    show.remove();
    hide.remove();
    frame.remove();
  };
}

function getKeyboardHeight(): number {
  if (typeof Keyboard.metrics !== 'function') return 0;
  const height = Keyboard.metrics()?.height;
  return typeof height === 'number' && Number.isFinite(height) ? height : 0;
}

/** The keyboard's height as the system gives it; `keyboardCover` turns it into what it hides. */
export function useKeyboardHeight(): number {
  return useSyncExternalStore(
    subscribeKeyboardHeight,
    getKeyboardHeight,
    () => 0,
  );
}

interface BaseSheetProps {
  visible: boolean;
  title?: string;
  eyebrow?: string;
  onClose?: () => void;
  closeLabel?: string;
  /**
   * A colour the sheet is lit in from its top edge. A toned sheet centres its
   * title and drops the eyebrow.
   */
  tone?: { from: string; to: string };
  /** One line under a toned sheet's title. */
  note?: string;
  /** A toned sheet's round button at the top left, the twin of its close. */
  onBack?: () => void;
  /** Something unsaved is inside: a swipe settles back and leaves `onClose` to ask. */
  holdsDraft?: boolean;
  /** Held under the content, always whole. */
  footer?: ReactNode;
  children: ReactNode;
  position?: 'top' | 'bottom';
  zIndex?: number;
  /**
   * Opt into the real glass material (iOS liquid glass, web backdrop blur).
   * Default false: the sheet is a flat raised panel with a cool hairline,
   * per docs/visual-direction-2026-09.md. Glass stays available for modals
   * that explicitly ask for it; nothing enables it by default.
   */
  glass?: boolean;
}

export function BaseSheet({
  visible,
  title,
  eyebrow = 'ACTION',
  onClose,
  closeLabel,
  tone,
  note,
  onBack,
  holdsDraft = false,
  footer,
  children,
  position = 'bottom',
  glass = false,
}: BaseSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const keyboardHeight = keyboardCover({
    os: Platform.OS,
    keyboardHeight: useKeyboardHeight(),
    insetBottom: insets.bottom,
  });
  // A sheet with no ceiling grows to its children. Anchored to the bottom,
  // that overflow leaves the screen upward and takes the header with it —
  // which is how ~40 sessions made "New session" unreachable. Bounding it here
  // is also what gives an inner FlatList a height to scroll within.
  const maxHeight = sheetMaxHeight({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    position,
    keyboardHeight,
  });
  const maxWidth = sheetMaxWidth({ windowWidth });
  // A toned sheet reaches the window's edges instead of floating inside them.
  const edge =
    tone && position === 'bottom'
      ? edgeSheetFrame({ windowWidth, windowHeight, insetTop: insets.top, keyboardHeight })
      : undefined;
  const hiddenOffset = position === 'bottom' ? 400 : -400;
  const translateY = useSharedValue(hiddenOffset);
  const [mounted, setMounted] = useState(visible);
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) setMounted(true);
  }

  useEffect(() => {
    // A sheet that was never up has no exit: its "unmount" would land late and
    // undo the next opening.
    if (!visible && !mounted) return;
    translateY.value = withTiming(
      visible ? 0 : hiddenOffset,
      {
        duration: Motion.duration.normal,
        easing: Easing.out(Easing.cubic),
      },
      (finished) => {
        if (finished && !visible) {
          runOnJS(setMounted)(false);
        }
      },
    );
  }, [hiddenOffset, mounted, translateY, visible]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  // ─── Swipe to dismiss ───
  //
  // A sheet that can only be closed by a Close button is a floating card. The
  // drag lives in one grab zone (the handle plus the header) rather than on
  // the whole sheet, so a FlatList inside the sheet keeps its own scroll and a
  // text field keeps its own gestures. It is gated on onClose because a sheet
  // with no way to close must not advertise a way to close.

  /** Back to rest after a drag that did not clear the bar. */
  const settleBack = useCallback(() => {
    // Reanimated shared value — mutable by design, not React state.
    // eslint-disable-next-line react-hooks/immutability
    translateY.value = withTiming(0, {
      duration: Motion.duration.fast,
      easing: Motion.easing.decelerate,
    });
  }, [translateY]);

  /** Commit the dismissal the finger started; onClose finishes the exit. */
  const flyOut = useCallback(() => {
    // Reanimated shared value — mutable by design, not React state.
    // eslint-disable-next-line react-hooks/immutability
    translateY.value = withTiming(hiddenOffset, {
      duration: Motion.duration.fast,
      easing: Motion.easing.accelerate,
    });
  }, [hiddenOffset, translateY]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        // Touch-down is a tap, not the start of a drag: claiming here would
        // steal the responder from the Close control on touch-down and break it.
        onStartShouldSetPanResponder: () => false,
        // Vertical intent only. A horizontal swipe inside the sheet is a
        // carousel, not a dismiss.
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dy) > SHEET_SWIPE.claim,
        onPanResponderMove: (_event, gesture) => {
          // Reanimated shared value — mutable by design, not React state.
          // eslint-disable-next-line react-hooks/immutability
          translateY.value = sheetSwipeOffset({
            delta: gesture.dy,
            position,
            hiddenTravel: hiddenOffset,
          });
        },
        onPanResponderRelease: (_event, gesture) => {
          if (
            !sheetSwipeShouldDismiss({
              // |offset| is how far the sheet has been dragged off rest. Which
              // way it went is carried by the mirrored velocity, so a wrong-way
              // drag cannot clear the travel bar on its own.
              travel: Math.abs(translateY.value),
              velocity: sheetSwipeVelocity({ vy: gesture.vy, position }),
            })
          ) {
            settleBack();
            return;
          }
          void haptics.light();
          if (holdsDraft) settleBack();
          else flyOut();
          onClose?.();
        },
        // The gesture was taken away mid-drag (a parent claimed it): settle,
        // never leave the sheet parked under a finger that is gone.
        onPanResponderTerminate: () => settleBack(),
      }),
    [flyOut, hiddenOffset, holdsDraft, onClose, position, settleBack, translateY],
  );

  if (!mounted) return null;

  const isBottom = position === 'bottom';

  const handleBackdrop = () => {
    if (onClose) {
      void haptics.light();
      onClose();
    }
  };

  // The eyebrow names what kind of sheet this is, quietly: sentence case,
  // tertiary, never the violet capitals the card stacks used to shout in.
  // Closing is one round control; its name (Close / Cancel / Dismiss) is what
  // a screen reader hears.
  const header = (
    <View style={styles.header}>
      <Text variant="eyebrow" color="tertiary" style={styles.eyebrow}>
        {sentenceCase(eyebrow)}
      </Text>
      {onClose ? (
        <PressableScale
          onPress={async () => {
            await haptics.light();
            onClose();
          }}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={closeLabel || 'Close'}
          style={styles.close}>
          <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} size={14} color="textSecondary" />
        </PressableScale>
      ) : null}
    </View>
  );

  // A toned sheet: the handle, a round close at the top right, and the title
  // centred with its note. The same drag zone, so it still swipes away.
  const tonedHeader = (
    <View {...(onClose ? panResponder.panHandlers : null)} style={styles.grabZone}>
      {onClose ? <View style={styles.grabHandle} /> : null}
      <View style={styles.tonedHead}>
        {title ? (
          <Text variant="title" style={styles.tonedTitle}>
            {title}
          </Text>
        ) : null}
        {note ? (
          <Text variant="callout" color="secondary" style={styles.note}>
            {note}
          </Text>
        ) : null}
      </View>
      {onBack ? (
        <PressableScale
          onPress={async () => {
            await haptics.light();
            onBack();
          }}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={styles.tonedBack}>
          <View style={styles.close}>
            <Icon
              name={{ ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left' }}
              size={18}
              color="textSecondary"
            />
          </View>
        </PressableScale>
      ) : null}
      {onClose ? (
        <PressableScale
          onPress={async () => {
            await haptics.light();
            onClose();
          }}
          accessibilityRole="button"
          accessibilityLabel={closeLabel || 'Close'}
          style={styles.tonedClose}>
          <View style={styles.close}>
            <Icon name={{ ios: 'xmark', android: 'close', web: 'close' }} size={14} color="textSecondary" />
          </View>
        </PressableScale>
      ) : null}
    </View>
  );

  const plainHeader = (
    <>
      {onClose ? (
        <View {...panResponder.panHandlers} style={styles.grabZone}>
          <View style={styles.grabHandle} />
          {header}
        </View>
      ) : (
        header
      )}
    </>
  );

  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onBack ?? onClose} statusBarTranslucent>
      <View style={[styles.overlay, isBottom ? styles.overlayBottom : styles.overlayTop]}>
        <Pressable style={styles.backdrop} onPress={handleBackdrop} accessibilityLabel="Dismiss sheet" />
        <Animated.View
          style={[
            isBottom ? styles.bottom : styles.top,
            {
              maxHeight: edge?.maxHeight ?? maxHeight,
              width: edge?.width ?? maxWidth,
              alignSelf: 'center',
              // Clear the system bars on the anchored edge; the opposite edge
              // is already handled by maxHeight. Bottom sheets also lift by IME
              // height minus that inset, so a field in the sheet stays on-screen.
              marginBottom: edge
                ? edge.marginBottom
                : isBottom
                ? sheetAnchoredEdgeMargin({
                    position: 'bottom',
                    inset: insets.bottom,
                    keyboardHeight,
                  })
                : 0,
              marginTop: isBottom
                ? 0
                : sheetAnchoredEdgeMargin({ position: 'top', inset: insets.top }),
            },
            animatedStyle,
          ]}>
          <GlassSurface
            variant="hero"
            glass={glass}
            padding={0}
            style={edge ? [styles.sheetSurface, styles.edgeSurface] : styles.sheetSurface}>
            {tone ? (
              <View
                testID="sheet-light"
                pointerEvents="none"
                style={[
                  styles.light,
                  glow(
                    `radial-gradient(74% 100% at 50% 0%, ${hexAlpha(tone.to, 0.85)} 0%, ${hexAlpha(tone.to, 0)} 100%)`,
                  ),
                ]}
              />
            ) : null}
            {tone ? tonedHeader : plainHeader}

            {title && !tone ? (
              <Text variant="title" style={styles.title}>
                {title}
              </Text>
            ) : null}

            <View
              style={[
                styles.content,
                tone && styles.tonedContent,
                {
                  paddingBottom: sheetContentPaddingBottom({
                    position,
                    inset: insets.bottom,
                    keyboardHeight,
                  }),
                },
              ]}>
              {children}
              {footer ? <SheetFooter>{footer}</SheetFooter> : null}
            </View>
          </GlassSurface>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
  },
  overlayBottom: {
    justifyContent: 'flex-end',
  },
  overlayTop: {
    justifyContent: 'flex-start',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: Palette.overlay,
  },
  // marginBottom / marginTop are applied inline so they can carry the safe-area
  // inset; these remain for anything reading the base style.
  bottom: {},
  top: {},
  // A floating pane of the raised step. Its only edge is light catching the
  // top lip (the inset highlight); the drop shadow separates it from the scrim.
  sheetSurface: {
    borderRadius: 28,
    borderWidth: 0,
    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08), 0 -12px 48px rgba(0,0,0,0.5)',
    overflow: 'hidden',
    // Never taller than the sheet: the header stays put and the content area
    // below it is what gives way.
    flexShrink: 1,
  },
  // Rounded at the top only; the other three edges are the window's.
  edgeSurface: {
    borderRadius: 0,
    borderTopLeftRadius: 32,
    borderTopRightRadius: 32,
  },
  header: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 6,
  },
  close: {
    width: 30,
    height: 30,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Palette.backgroundInset,
  },
  // The whole handle+header strip is one drag surface, so the gesture works
  // from the handle or from the title without a wider invisible target.
  grabZone: {
    flexShrink: 0,
  },
  // The affordance itself: a quiet, centred pill above the eyebrow. Width and
  // height are the numbers iOS itself uses, so the sheet reads as draggable
  // without a label explaining it.
  grabHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    marginTop: 8,
    borderRadius: Radius.full,
    backgroundColor: Palette.borderStrong,
  },
  eyebrow: {
    flexShrink: 1,
  },
  // Sheet titles are the serif voice at a size a sheet can carry.
  title: {
    flexShrink: 0,
    fontSize: 26,
    lineHeight: 32,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  light: { position: 'absolute', top: 0, left: 0, right: 0, height: 180 },
  tonedHead: { minHeight: 40, paddingTop: 14, paddingBottom: 12 },
  // The title keeps clear of the round buttons; the note sits under them and
  // has the sheet's width, so it holds one line.
  tonedTitle: { textAlign: 'center', fontSize: 32, lineHeight: 36, paddingHorizontal: 58 },
  note: { textAlign: 'center', marginTop: 4, fontSize: 15, paddingHorizontal: 18 },
  tonedBack: {
    position: 'absolute',
    top: 8,
    left: 8,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tonedClose: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    // Shrinks before the header does, so a long list scrolls inside the sheet
    // rather than pushing the title off the top of the screen.
    flexShrink: 1,
    paddingHorizontal: 8,
    paddingBottom: 8,
  },
  // A toned sheet's content pads itself, so sideways rows reach the edges.
  tonedContent: { paddingHorizontal: 0 },
});
