import { StyleSheet, View } from 'react-native';

import { BaseSheet, Button, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { SPEECH_RECOGNITION_DISCLOSURE } from '@/lib/voice/mic-disclosure';
import { haptics } from '@/lib/haptics';

/**
 * The app's own words before the microphone is used, drawn on the composer's
 * first hold and on every hold after until the operator agrees. Play's User
 * Data policy asks for a prominent in-app disclosure before the microphone is
 * accessed, not only the operating system's dialog; dictation had none, so a
 * phone that had never started a hands-free call could be recorded having
 * agreed to nothing but the OS prompt (VS-225).
 *
 * The words and the record are the disclosure module's: the sheet cannot drift
 * from what `startSpeechRecognition` refuses to start without, and the seam
 * keeps its own copy of the rule for a surface that forgets.
 *
 * `I agree` records the agreement and starts nothing — the operator's next
 * press of the mic is the hold they asked for — and `Cancel` records nothing,
 * so the next hold asks again.
 */
export function MicDisclosureSheet({
  visible,
  onAgree,
  onCancel,
}: {
  visible: boolean;
  onAgree: () => void;
  onCancel: () => void;
}) {
  if (!visible) return null;

  return (
    <BaseSheet
      visible={visible}
      eyebrow="VOICE INPUT"
      onClose={onCancel}
      closeLabel="Cancel"
      position="bottom">
      <View style={styles.content}>
        <Text variant="title">Use your voice to write a message?</Text>

        <Text color="secondary" style={styles.disclosure}>
          {SPEECH_RECOGNITION_DISCLOSURE}
        </Text>

        <View style={styles.footer}>
          <Button
            label="Cancel"
            variant="secondary"
            onPress={async () => {
              await haptics.light();
              onCancel();
            }}
            style={styles.footerButton}
          />
          <Button
            label="I agree"
            onPress={async () => {
              await haptics.success();
              onAgree();
            }}
            style={styles.footerPrimary}
          />
        </View>
      </View>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  disclosure: {
    marginTop: Spacing.two,
    lineHeight: 20,
  },
  footer: {
    flexDirection: 'row',
    gap: Spacing.two,
    paddingTop: Spacing.three,
    marginTop: Spacing.two,
  },
  footerButton: {
    flex: 1,
  },
  footerPrimary: {
    flex: 2,
  },
});
