import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Dimensions,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text as RNText,
  View,
  type LayoutChangeEvent,
  Platform,
} from 'react-native';

import { Text, TextField } from '@/components/ui';
import type { TextFieldHandle } from '@/components/ui/TextField';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { glow } from '@/lib/motion/glow';
import {
  ctrlChord,
  fitTerminal,
  KEY_SEQUENCES,
  rowText,
  runStyle,
  withCursor,
  type ScreenModel,
  type ScreenRun,
} from '@/lib/terminal/screen';

/** Cell size for the monospace face at this font size (JetBrains Mono is 0.6em wide). */
const FONT_SIZE = 12;
const CELL_WIDTH = FONT_SIZE * 0.6;
const LINE_HEIGHT = 16;

/**
 * The field always holds this one character. The kit field on iOS reports no
 * key events, so a Backspace shows up only as the character disappearing, and
 * typed text as what follows it.
 */
export const KEY_SENTINEL = ' ';

/**
 * Bytes that turn what the keyboard field held into what it holds now: a
 * Backspace for each character taken away, then what was added. The field
 * keeps what was typed until Enter, because React Native drops a reset made
 * while more keys are in flight.
 */
export function keysFromFieldText(text: string, previous: string = KEY_SENTINEL): string {
  let same = 0;
  while (same < previous.length && same < text.length && previous[same] === text[same]) same += 1;
  let removed = previous.length - same;
  // The placeholder was never sent, so losing it along with typed text is not
  // one more Backspace; losing it alone is.
  if (same === 0 && previous.length > KEY_SENTINEL.length) removed -= KEY_SENTINEL.length;
  return KEY_SEQUENCES.backspace.repeat(removed) + text.slice(same).replace(/\n/g, '\r');
}

/** A first guess at the screen size before the view is laid out. */
export function initialTerminalSize(): { cols: number; rows: number } {
  const window = Dimensions.get('window');
  return fitTerminal(window.width - 48, window.height * 0.5, CELL_WIDTH, LINE_HEIGHT);
}

type KeyName = keyof typeof KEY_SEQUENCES;

/** Just past the 420 ms the full page takes to arrive. */
const KEYBOARD_AFTER_MS = 450;

const KEY_BAR: { label: string; key?: KeyName; ctrl?: true; text?: string; a11y: string }[] = [
  { label: 'esc', key: 'esc', a11y: 'Escape' },
  { label: 'ctrl', ctrl: true, a11y: 'Control, applies to the next key' },
  { label: 'tab', key: 'tab', a11y: 'Tab' },
  { label: '↑', key: 'up', a11y: 'Up arrow' },
  { label: '↓', key: 'down', a11y: 'Down arrow' },
  { label: '←', key: 'left', a11y: 'Left arrow' },
  { label: '→', key: 'right', a11y: 'Right arrow' },
  { label: '|', text: '|', a11y: 'Pipe' },
  { label: '~', text: '~', a11y: 'Tilde' },
  { label: '/', text: '/', a11y: 'Slash' },
  { label: '-', text: '-', a11y: 'Dash' },
  { label: 'pgup', key: 'pageUp', a11y: 'Page up' },
  { label: 'pgdn', key: 'pageDown', a11y: 'Page down' },
];

const Row = memo(function Row({ runs, defaults }: { runs: ScreenRun[]; defaults: { fg: string; bg: string } }) {
  return (
    <RNText style={styles.row} numberOfLines={1} allowFontScaling={false}>
      {runs.length === 0 ? ' ' : runs.map((run, index) => (
        <RNText
          key={index}
          style={[
            runStyle(run, defaults),
            run.b ? styles.bold : null,
            run.i ? styles.italic : null,
            run.u || run.s ? { textDecorationLine: run.u && run.s ? 'underline line-through' : run.u ? 'underline' : 'line-through' } : null,
            run.d ? styles.dim : null,
          ]}>
          {run.t}
        </RNText>
      ))}
    </RNText>
  );
});

export type FullTerminalProps = {
  screen: ScreenModel;
  connected: boolean;
  /** Raw bytes for the PC's terminal. */
  onKeys: (data: string) => void;
  /** The size the view can show, in cells. */
  onResize: (cols: number, rows: number) => void;
  /** Rows that scrolled off the top, oldest first. */
  offer?: React.ReactNode;
  /** The front Bot's light, for the one key that is a link. */
  tint?: string;
  loadHistory?: () => Promise<ScreenRun[][]>;
};

/**
 * A real terminal: the PC's screen drawn cell for cell, a hidden field that
 * takes the phone keyboard, and a key bar for the keys a phone keyboard lacks.
 */
export function FullTerminal({ screen, connected, onKeys, onResize, loadHistory, offer, tint }: FullTerminalProps) {
  const tokens = useTokens();
  const inputRef = useRef<TextFieldHandle>(null);
  const [fieldText, setFieldText] = useState(KEY_SENTINEL);
  const typed = useRef(KEY_SENTINEL);
  const [ctrl, setCtrl] = useState(false);
  const [history, setHistory] = useState<ScreenRun[][] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyScroll = useRef<ScrollView>(null);
  const placeHistory = useRef(false);
  const screenHeight = useRef(0);
  const lastSize = useRef('');
  const resizeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const defaults = useMemo(() => ({ fg: tokens.textPrimary, bg: tokens.backgroundInset }), [tokens]);

  const send = useCallback((data: string) => {
    if (!data) return;
    if (ctrl) {
      setCtrl(false);
      onKeys(ctrlChord(data));
      return;
    }
    onKeys(data);
  }, [ctrl, onKeys]);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    screenHeight.current = height - Spacing.two * 2;
    const size = fitTerminal(width - Spacing.two * 2, height - Spacing.two * 2, CELL_WIDTH, LINE_HEIGHT);
    const key = `${size.cols}x${size.rows}`;
    if (key === lastSize.current) return;
    lastSize.current = key;
    // The keyboard opening and closing resizes the view in steps; send the
    // size it settles on.
    if (resizeTimer.current) clearTimeout(resizeTimer.current);
    resizeTimer.current = setTimeout(() => onResize(size.cols, size.rows), 200);
  }, [onResize]);

  useEffect(() => () => {
    if (resizeTimer.current) clearTimeout(resizeTimer.current);
  }, []);

  const resetField = useCallback(() => {
    typed.current = KEY_SENTINEL;
    setFieldText(KEY_SENTINEL);
  }, []);

  const onChangeText = useCallback((text: string) => {
    const keys = keysFromFieldText(text, typed.current);
    typed.current = text;
    setFieldText(text);
    // With the placeholder gone there is nothing left for Backspace to delete.
    if (!text.startsWith(KEY_SENTINEL)) resetField();
    if (keys) send(keys);
  }, [resetField, send]);

  const showHistory = useCallback(async () => {
    if (!loadHistory) return;
    if (history) {
      setHistory(null);
      return;
    }
    try {
      setHistoryError(null);
      const earlier = await loadHistory();
      placeHistory.current = true;
      setHistory(earlier);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : String(error));
    }
  }, [history, loadHistory]);

  const openKeyboard = useCallback(() => {
    const field = inputRef.current;
    // Put away with Back, the keyboard leaves the field focused, and Android
    // shows nothing for a focus it already has.
    if (Platform.OS === 'android' && !Keyboard.isVisible() && field?.isFocused()) field.blur();
    field?.focus();
  }, []);

  // The page opens to be typed on. Once, when the PC's screen is live, and after
  // the page has arrived: Android shows nothing for a field focused on the way in.
  const raised = useRef(false);
  useEffect(() => {
    if (!connected || raised.current) return undefined;
    const timer = setTimeout(() => {
      raised.current = true;
      openKeyboard();
    }, KEYBOARD_AFTER_MS);
    return () => clearTimeout(timer);
  }, [connected, openKeyboard]);

  const rows = screen.lines.map((runs, y) => (y === screen.cursor.y && screen.cursor.visible && connected ? withCursor(runs, screen.cursor.x) : runs));

  const liveRows = rows.map((runs, y) => <Row key={y} runs={runs} defaults={defaults} />);

  return (
    <View style={styles.container}>
      <Pressable
        style={styles.screen}
        onPress={openKeyboard}
        onLayout={onLayout}
        accessibilityRole="none"
        accessibilityLabel={`Terminal screen. ${screen.lines.map(rowText).filter(Boolean).slice(-3).join('. ')}`}
        accessibilityHint="Tap to type">
        {history && !screen.alt ? (
          // One scroll for both: the live rows fill the box, so a separate list
          // above them would be given no height.
          <ScrollView
            ref={historyScroll}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => {
              if (!placeHistory.current) return;
              placeHistory.current = false;
              // Open on the page just above the live screen.
              historyScroll.current?.scrollTo({ y: Math.max(0, history.length * LINE_HEIGHT - screenHeight.current), animated: false });
            }}>
            {history.map((runs, index) => <Row key={`h${index}`} runs={runs} defaults={defaults} />)}
            {liveRows}
          </ScrollView>
        ) : <View>{liveRows}</View>}
      </Pressable>

      <TextField
        inputRef={inputRef}
        value={fieldText}
        onChangeText={onChangeText}
        // Keep typing after Enter, as a terminal does.
        submitBehavior="submit"
        onSubmitEditing={() => {
          send(KEY_SEQUENCES.enter);
          resetField();
          // The SwiftUI field has no such setting: ask for the focus back.
          if (Platform.OS === 'ios') setTimeout(() => inputRef.current?.focus(), 0);
        }}
        autoCapitalize="none"
        autoCorrect={false}
        style={styles.hiddenInput}
        accessibilityLabel="Terminal keyboard input"
      />

      {offer}
      <ScrollView horizontal style={styles.keyBarScroll} keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.keyBar}>
        {loadHistory && !screen.alt ? (
          <Pressable style={[styles.key, KEY_FACE]} onPress={() => void showHistory()} accessibilityRole="button" accessibilityLabel={history ? 'Hide earlier output' : 'Show earlier output'}>
            <Text variant="caption" color={tint ? undefined : 'secondary'} style={[styles.keyLabel, !!tint && { color: tint }]}>{history ? 'hide earlier' : 'earlier'}</Text>
          </Pressable>
        ) : null}
        {KEY_BAR.map((item) => {
          const active = item.ctrl && ctrl;
          return (
            <Pressable
              key={item.label}
              style={[styles.key, active ? { borderTopColor: tokens.accent, backgroundColor: tokens.accentMuted } : KEY_FACE]}
              onPress={() => {
                if (item.ctrl) setCtrl((value) => !value);
                else if (item.key) onKeys(KEY_SEQUENCES[item.key]);
                else if (item.text) send(item.text);
              }}
              accessibilityRole="button"
              accessibilityLabel={item.a11y}
              accessibilityState={item.ctrl ? { selected: ctrl } : undefined}>
              <Text variant="caption" color={active ? 'accent' : 'primary'} style={styles.keyLabel}>{item.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {historyError ? <Text variant="caption" color="secondary">{`Couldn't load earlier output: ${historyError}`}</Text> : null}
    </View>
  );
}

/** A key's face: dark, a little lighter at the top. */
const KEY_FACE = glow('linear-gradient(180deg, #2a2a31 0%, #1c1c21 100%)');

const styles = StyleSheet.create({
  container: { flex: 1, gap: Spacing.two },
  screen: {
    flex: 1,
    padding: Spacing.two,
    overflow: 'hidden',
  },
  row: {
    // react-native-web clips one line with nowrap, which folds runs of spaces.
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'pre' } as object) : null),
    fontFamily: FontFamily.mono,
    fontSize: FONT_SIZE,
    lineHeight: LINE_HEIGHT,
    height: LINE_HEIGHT,
  },
  bold: { fontFamily: FontFamily.monoBold },
  italic: { fontStyle: 'italic' },
  dim: { opacity: 0.6 },
  hiddenInput: { position: 'absolute', width: 1, height: 1, opacity: 0, left: -10, top: -10 },
  keyBar: { gap: 6, paddingTop: 2, paddingBottom: 6 },
  // A ScrollView grows by default and would split the height with the screen.
  keyBarScroll: { flexGrow: 0 },
  keyLabel: { fontFamily: FontFamily.mono, fontSize: 14 },
  key: {
    minWidth: 46,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 13,
    backgroundColor: '#1c1c21',
    borderTopWidth: 1,
    borderTopColor: '#ffffff24',
    boxShadow: '0 2px 0 #000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
