/**
 * The way to pair a PC: the three steps on it, and the camera that reads what
 * it shows. First launch and Add a PC hold the same ones.
 */
import * as Clipboard from 'expo-clipboard';
import { useRef, useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, View } from 'react-native';

import { Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { openCamera } from '@/lib/onboarding/open-camera';

const START_COMMAND = 'node gate/cli.mjs start';
const PAIR_PAGE = 'localhost:8760/pair';
const GUIDE_URL = 'https://github.com/ethanjones1132-lab/Versutus#versutus-gate';

export function PairSteps() {
  const tokens = useTokens();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const copy = async (value: string) => {
    setProblem(null);
    try {
      await Clipboard.setStringAsync(value);
      setCopied(value);
    } catch {
      setCopied(null);
      setProblem('Couldn’t copy. Type it on the PC.');
    }
  };
  const page = `http://${PAIR_PAGE}`;

  return (
    <View style={[styles.card, { backgroundColor: tokens.stagePanel }]}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityLabel="Start the Gate on your PC"
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        style={styles.step}>
        <StepNumber value="1" />
        <View style={styles.text}>
          <Text variant="headline">Start the Gate on your PC</Text>
          <Text variant="caption" color="secondary">Already running? Go to step 2.</Text>
        </View>
        <Icon
          name={
            open
              ? { ios: 'chevron.down', android: 'expand_more', web: 'expand_more' }
              : { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }
          }
          size={18}
          color="textTertiary"
        />
      </Pressable>
      {open ? (
        <View style={styles.more}>
          <Code
            value={START_COMMAND}
            label="Copy the start command"
            copied={copied === START_COMMAND}
            onCopy={() => void copy(START_COMMAND)}
          />
          <Text variant="caption" color="secondary">Run it from your Versutus folder.</Text>
          <Pressable
            onPress={() =>
              void Linking.openURL(GUIDE_URL).catch(() =>
                setProblem('Couldn’t open the guide. Visit github.com/ethanjones1132-lab/Versutus.'),
              )
            }
            accessibilityRole="link"
            accessibilityLabel="Open the Gate setup guide"
            style={styles.guide}>
            <Text variant="link" color="accent">Open the Gate setup guide</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={styles.step}>
        <StepNumber value="2" />
        <View style={styles.text}>
          <Text variant="headline">Open this page on the PC</Text>
          <Code value={PAIR_PAGE} label="Copy the page address" copied={copied === page} onCopy={() => void copy(page)} />
        </View>
      </View>
      <View style={styles.step}>
        <StepNumber value="3" />
        <View style={styles.text}>
          <Text variant="headline">Scan the code it shows</Text>
          <Text variant="caption" color="secondary">Your camera opens Versutus again.</Text>
        </View>
      </View>
      {problem ? (
        <Text variant="caption" color="statusDisconnected" style={styles.problem}>
          {problem}
        </Text>
      ) : null}
    </View>
  );
}

function StepNumber({ value }: { value: string }) {
  const tokens = useTokens();
  return (
    <Text style={[styles.number, { color: tokens.accentWarm }]} maxFontSizeMultiplier={1.4}>
      {value}
    </Text>
  );
}

function Code({
  value,
  label,
  copied,
  onCopy,
}: {
  value: string;
  label: string;
  copied: boolean;
  onCopy: () => void;
}) {
  const tokens = useTokens();
  return (
    <Pressable
      onPress={onCopy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityValue={{ text: copied ? 'Copied' : value }}
      style={[styles.code, { backgroundColor: tokens.background }]}>
      <Text variant="mono" style={styles.codeText}>{value}</Text>
      <Text variant="caption" color="accent">{copied ? 'Copied' : 'Copy'}</Text>
    </Pressable>
  );
}

/** Opens the camera; where the phone won't allow it, says to open it by hand. */
export function CameraButton() {
  const tokens = useTokens();
  const [refused, setRefused] = useState(false);
  const opening = useRef(false);

  if (Platform.OS !== 'android' || refused) {
    return (
      <Text variant="callout" style={styles.byHand}>
        Open your camera and point it at the code
      </Text>
    );
  }
  const press = async () => {
    if (opening.current) return;
    opening.current = true;
    const opened = await openCamera();
    opening.current = false;
    if (!opened) setRefused(true);
  };
  return (
    <PressableScale
      onPress={() => void press()}
      accessibilityRole="button"
      accessibilityLabel="Open the camera"
      style={[styles.camera, { backgroundColor: tokens.accentDeep, borderColor: tokens.accent }]}>
      <Icon name={{ ios: 'camera', android: 'photo_camera', web: 'photo_camera' }} size={20} color="textPrimary" />
      <Text variant="callout" style={styles.cameraText} maxFontSizeMultiplier={1.6}>
        Open the camera
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, paddingVertical: Spacing.one },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 14, paddingHorizontal: 15, paddingVertical: 13 },
  number: { width: 18, textAlign: 'center', fontFamily: FontFamily.serif, fontSize: 25, lineHeight: 27 },
  text: { flex: 1, gap: 2 },
  more: { paddingLeft: 47, paddingRight: 15, gap: Spacing.one },
  code: {
    minHeight: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    // A wrapping row packs its lines to the top on web without this.
    alignContent: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    paddingHorizontal: 11,
    paddingVertical: Spacing.one,
    borderRadius: 9,
    marginTop: 6,
  },
  codeText: { flexShrink: 1 },
  guide: { minHeight: 44, justifyContent: 'center' },
  problem: { paddingHorizontal: 15, paddingBottom: Spacing.two },
  camera: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    borderRadius: 26,
    borderWidth: StyleSheet.hairlineWidth,
    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.22), 0 10px 28px rgba(139,124,255,0.28)',
  },
  // Pure white on the violet, as the primary button is (4.76:1).
  cameraText: { flexShrink: 1, color: '#FFFFFF', fontFamily: FontFamily.sansSemiBold, textAlign: 'center' },
  byHand: { textAlign: 'center', minHeight: 52, paddingVertical: Spacing.three },
});
