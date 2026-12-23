import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ComposerKeyboardLift } from '@/components/layout/ComposerKeyboardLift';
import { FullTerminal, initialTerminalSize } from '@/components/terminal/full-terminal';
import { TerminalOutput } from '@/components/terminal/terminal-output';
import { Button, Card, Chip, ConfirmSheet, ErrorCard, Text, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useShell } from '@/context/shell-provider';
import { useTokens } from '@/hooks/use-tokens';
import { ansiPlainText } from '@/lib/terminal/ansi';
import { rowText } from '@/lib/terminal/screen';
import { terminalKeyboardBehavior } from '@/lib/terminal/keyboard-behavior';
import { haptics } from '@/lib/haptics';
import { createTypedCommand, type Echo } from '@/lib/terminal/typed-command';
import type { Origin } from './terminal-card';
const HISTORY_LIMIT = 40;

export function TerminalFull({from, onClose, onMake}: {from: Origin; onClose:()=>void; onMake?:(line:Echo)=>void}) {
  const { status } = useGateway();
  const tokens = useTokens();
  const reduced = useReducedMotion();
  const win = useWindowDimensions();
  const [progress] = useState(() => new Animated.Value(0));
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState(false);
  const [input, setInput] = useState('');
  const [inputHistory, setInputHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [outputCopied, setOutputCopied] = useState(false);
  const outputCopiedResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insets = useSafeAreaInsets();
  // The shell lives above the screens; this page only draws it.
  const shell = useShell();
  const { open: openShell, send: sendKeys, resize: resizeShell, history: loadShellHistory, screen, lines: terminalLines } = shell;
  const shellKind = shell.mode;
  const terminalConnected = shell.phase === 'live' && status === 'connected';
  const [tracker] = useState(createTypedCommand);
  const [offer, setOffer] = useState<Echo|null>(null);
  useEffect(()=>{
    if (!terminalConnected) tracker.clear();
    else tracker.screen(screen);
    const next=tracker.last();
    const frame=requestAnimationFrame(()=>setOffer(next));
    return ()=>cancelAnimationFrame(frame);
  },[tracker,terminalConnected,screen]);
  const errorText = shell.error ?? shell.endedNote;
  const startTerminal = useCallback(() => openShell(initialTerminalSize()), [openShell]);
  const shown = useRef(false);
  useEffect(() => {
    if (status !== 'connected') { shown.current = false; return; }
    if (!shown.current && !shell.endedNote && (!shell.error || shell.phase === 'failed')) void startTerminal();
    shown.current = true;
  }, [status, startTerminal, shell.endedNote, shell.phase, shell.error]);
  useEffect(() => {
    const travel = Animated.timing(progress, {toValue:1,duration:reduced ? 120:420,
      easing:Easing.bezier(.22,.75,.18,1),useNativeDriver:false});
    travel.start();
    return () => { travel.stop(); if (outputCopiedResetRef.current) clearTimeout(outputCopiedResetRef.current); };
  },[progress,reduced]);
  const tween = (a:number,b:number)=>progress.interpolate({inputRange:[0,1],outputRange:[a,b]});
  const finish = async () => {
    setConfirm(false);
    await shell.end();
  };
  const ending = useRef(false);
  useEffect(() => {
    if (ending.current && shell.phase === 'none') onClose();
    if (shell.error) ending.current=false;
  },[shell.phase,shell.error,onClose]);
  const endShell = () => { ending.current=true; void finish(); };
  // The feel of an open landing or failing, for one started from this page.
  const phaseRef = useRef(shell.phase);
  useEffect(() => {
    const before = phaseRef.current;
    phaseRef.current = shell.phase;
    if (before !== 'opening') return;
    if (shell.phase === 'live') void haptics.success();
    else if (shell.phase === 'failed') void haptics.error();
  }, [shell.phase]);

  // Same copy contract as the RPC/Agent CommandLogSheet: the visible lines go
  // to the clipboard as plain text (ANSI stripped), with a copied flash.
  const copyTerminalOutput = useCallback(async () => {
    await haptics.success();
    await Clipboard.setStringAsync(shellKind === 'pty'
      ? screen.lines.map(rowText).join('\n').replace(/\s+$/, '')
      : terminalLines.map((line) => ansiPlainText(line.text)).join('\n'));
    setOutputCopied(true);
    if (outputCopiedResetRef.current) clearTimeout(outputCopiedResetRef.current);
    outputCopiedResetRef.current = setTimeout(() => setOutputCopied(false), 2000);
  }, [screen, shellKind, terminalLines]);

  const sendToTerminal = useCallback(async () => {
    const value = input.trimEnd();
    if (!terminalConnected || !value) return;
    const payload = value.endsWith('\n') ? value : `${value}\n`;
    setTyped(true);
    setInput('');
    setHistoryIndex(-1);
    setInputHistory((previous) => [value, ...previous.filter((item) => item !== value)].slice(0, HISTORY_LIMIT));
    await haptics.light();
    if (await sendKeys(payload)) return;
    // Restore the text the failed send cleared, but only while the field is
    // still empty: anything typed during the round-trip belongs to the
    // operator and must not be overwritten.
    setInput((current) => (current.length === 0 ? value : current));
  }, [input, sendKeys, terminalConnected]);

  const handleInputKeyPress = useCallback(
    (event: { nativeEvent: { key: string } }) => {
      if (event.nativeEvent.key === 'ArrowUp' && inputHistory.length > 0) {
        const nextIndex = Math.min(historyIndex + 1, inputHistory.length - 1);
        setHistoryIndex(nextIndex);
        setInput(inputHistory[nextIndex] ?? '');
      } else if (event.nativeEvent.key === 'ArrowDown' && historyIndex >= 0) {
        const nextIndex = historyIndex - 1;
        setHistoryIndex(nextIndex);
        setInput(nextIndex >= 0 ? inputHistory[nextIndex] ?? '' : '');
      }
    },
    [historyIndex, inputHistory],
  );
  return <Modal transparent visible onRequestClose={onClose} statusBarTranslucent>
    <Animated.View style={[styles.frame, reduced ? { ...StyleSheet.absoluteFill, opacity:progress } : {
      left:tween(from.x,0),top:tween(from.y,0),width:tween(from.width,win.width),height:tween(from.height,win.height),
      borderRadius:tween(26,0),
    },{paddingTop:insets.top,paddingBottom:insets.bottom}]}>
      <View style={styles.header}>
        <Pressable accessibilityLabel="Back" accessibilityRole="button" style={styles.action} onPress={onClose}><Text variant="headline">‹</Text></Pressable>
        <Text numberOfLines={1} style={{flex:1}}>{screen.title || 'Terminal'}</Text>
        <Button label="End shell" size="sm" variant="ghost" onPress={()=>typed || shellKind === 'pty' ? setConfirm(true):endShell()} disabled={shell.phase === 'none'} />
      </View>
      {errorText && <ErrorCard cause={errorText} affected="Terminal" next="Check the connection, then try again."
        retryLabel={shell.endedNote ? 'Open new shell':'Reconnect'} onRetry={() => void startTerminal()} />}
      {!errorText && (shell.phase === 'none' || shell.phase === 'waiting') &&
        <Button label={shell.phase === 'none'?'Open new shell':'Return to shell'} onPress={()=>void startTerminal()} />}
          <View
            style={[
              styles.terminalPane,
              {
                backgroundColor: tokens.backgroundInset,
                borderColor: tokens.border,
              },
              // A real terminal draws its own screen below; the pane keeps
              // only its status line.
              shellKind === 'pty' ? styles.terminalPaneBanner : null,
            ]}>
            <View style={[styles.terminalBanner, { borderBottomColor: tokens.border }]}>
              <View
                style={[
                  styles.terminalBannerDot,
                  { backgroundColor: terminalConnected ? tokens.statusConnected : tokens.statusConnecting },
                ]}
              />
              <Text variant="caption" color={terminalConnected ? 'statusConnected' : 'secondary'}>
                {terminalConnected
                  ? 'Connected'
                  : shell.phase === 'none' ? 'Ended' : shell.phase === 'waiting' ? 'Waiting' : shell.error
                    ? "Couldn't start"
                    : 'Starting…'}
              </Text>
              <Pressable
                style={styles.terminalBannerCopy}
                onPress={() => void copyTerminalOutput()}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel={outputCopied ? 'Output copied' : 'Copy terminal output'}>
                <Text variant="caption" color="accent">
                  {outputCopied ? 'Copied' : 'Copy'}
                </Text>
              </Pressable>
            </View>
            {shellKind === 'pty' ? null : <TerminalOutput lines={terminalLines}  />}
          </View>

          {shellKind === 'pty' ? (
            <View style={styles.fullTerminal}>
              <FullTerminal
                screen={screen}
                connected={terminalConnected}
                offer={offer && onMake && <Button variant="ghost" label={'Make a button from ‘'+offer.command+'’'} onPress={()=>onMake(offer)} />}
                onKeys={(data)=>{
                  setTyped(true);
                  tracker.keys(data,screen);
                  void sendKeys(data).then(sent=>{
                    if (!sent) tracker.clear();
                    setOffer(tracker.last());
                  });
                }}
                onResize={resizeShell}
                loadHistory={loadShellHistory}
              />
            </View>
          ) : (() => {
            const terminalComposerInner = (
              <ComposerKeyboardLift>
                {inputHistory.length > 0 ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    style={styles.historyScroll}
                    contentContainerStyle={styles.historyRow}>
                    {inputHistory.map((command) => (
                      <Chip
                        key={command}
                        label={command}
                        onPress={() => setInput(command)}
                        style={styles.historyChip}
                      />
                    ))}
                  </ScrollView>
                ) : null}
                <Card
                  padding={Spacing.two}
                  style={[styles.inputCard, { borderColor: tokens.border }]}
                >
                  <TextField
                    value={input}
                    onChangeText={setInput}
                    onKeyPress={handleInputKeyPress}
                    placeholder="Enter a command"
                    onSubmitEditing={() => void sendToTerminal()}
                    returnKeyType="send"
                    accessibilityLabel="Terminal input"
                    style={styles.input}
                  />
                  <Button label="Send" size="sm" onPress={() => void sendToTerminal()} />
                </Card>
              </ComposerKeyboardLift>
            );
            if (terminalKeyboardBehavior(Platform.OS) === 'padding') {
              return (
                <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top}>
                  {terminalComposerInner}
                </KeyboardAvoidingView>
              );
            }
            return terminalComposerInner;
          })()}
      <ConfirmSheet visible={confirm} title="End shell?" message="This stops the shell and its work on your PC."
        confirmLabel="End shell" danger onCancel={()=>setConfirm(false)} onConfirm={endShell} />
    </Animated.View>
  </Modal>;
}

const styles = StyleSheet.create({
  frame:{position:'absolute',overflow:'hidden',backgroundColor:'#08080b'},
  header:{minHeight:64,paddingHorizontal:12,flexDirection:'row',alignItems:'center',gap:8},
  action:{width:44,height:48,justifyContent:'center',alignItems:'center'},
  fullTerminal:{flex:1,minHeight:0,paddingHorizontal:8},
  terminalPaneBanner:{flex:0,minHeight:42},
  terminalPane: {
    flex: 1,
    marginHorizontal: Spacing.four,
    minHeight: 180,
    borderRadius: Radius.lg,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  terminalBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    borderBottomWidth: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(0,0,0,0.18)',
  },
  terminalBannerCopy: {
    marginLeft: 'auto',
  },
  terminalBannerDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  historyRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    paddingHorizontal: Spacing.four,
    paddingVertical: Spacing.one,
  },
  historyScroll: {
    flexGrow: 0,
  },
  historyChip: {
    maxWidth: 160,
  },
  inputCard: {
    marginHorizontal: Spacing.four,
    marginBottom: Spacing.two,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Spacing.two,
    borderRadius: Radius.xl,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: {
    flex: 1,
    minHeight: 40,
    maxHeight: 140,
    fontSize: 14,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
    // The input card owns the chrome (accent border, Radius.xl); the kit
    // field renders bare inside it, same idiom as the chat composer.
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderRadius: 0,
  },
});
