import * as Clipboard from 'expo-clipboard';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';

import { BotFigureAt } from '@/components/chat/reply/reply-figure';
import { Icon, PressableScale, Text, type IconName } from '@/components/ui';
import { formatClockTime } from '@/lib/format';
import { haptics } from '@/lib/haptics';
import {
  isSpeaking,
  speakReply,
  speechAvailable,
  stopSpeech,
  subscribeSpeech,
  type ReplyVoice,
} from '@/lib/voice/speech';

/** The reply being read by its Listen key, if any. */
let listening: string | undefined;

function subscribe(onChange: () => void): () => void {
  return subscribeSpeech(() => {
    if (!isSpeaking()) listening = undefined;
    onChange();
  });
}

/** Stop a reply started with Listen; anything else being read is left alone. */
export function stopListening(): void {
  if (!listening) return;
  listening = undefined;
  void stopSpeech();
}

async function listen(id: string, text: string, voice: ReplyVoice | undefined) {
  await stopSpeech();
  listening = id;
  if (!(await speakReply(text, voice ?? {}))) listening = undefined;
}

/** Whether this device can read aloud, and whether it is reading this reply. */
export function useListen(id: string, text: string, voice?: ReplyVoice) {
  const [canSpeak, setCanSpeak] = useState(false);
  const reading = useSyncExternalStore(subscribe, () => listening === id && isSpeaking(), () => false);
  useEffect(() => {
    let live = true;
    void speechAvailable().then((available) => {
      if (live) setCanSpeak(available);
    });
    return () => {
      live = false;
    };
  }, []);
  return { canSpeak, reading, toggle: () => void (reading ? stopSpeech() : listen(id, text, voice)) };
}

const ICONS = {
  copy: { ios: 'doc.on.doc', android: 'content_copy', web: 'content_copy' },
  copied: { ios: 'checkmark', android: 'check', web: 'check' },
  listen: { ios: 'speaker.wave.2', android: 'volume_up', web: 'volume_up' },
  stop: { ios: 'stop.fill', android: 'stop', web: 'stop' },
  again: { ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' },
} as const;

function Key({ label, icon, onPress }: { label: string; icon: IconName; onPress: () => void }) {
  return (
    <PressableScale
      onPress={async () => {
        await haptics.light();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={styles.key}>
      <Icon name={icon} size={19} color="textSecondary" />
    </PressableScale>
  );
}

/** Copy, Listen and Ask again for a reply that has finished. */
function Keys({ id, text, voice, callActive, onAskAgain }: {
  id: string;
  text: string;
  voice?: ReplyVoice;
  callActive?: boolean;
  onAskAgain?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const { canSpeak, reading, toggle } = useListen(id, text, voice);

  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await Clipboard.setStringAsync(text);
    } catch {
      return;
    }
    await haptics.success();
    setCopied(true);
  };

  return (
    <View style={styles.keys}>
      {text ? <Key label={copied ? 'Copied' : 'Copy'} icon={copied ? ICONS.copied : ICONS.copy} onPress={() => void copy()} /> : null}
      {text && canSpeak && !callActive ? (
        <Key
          label={reading ? 'Stop reading' : 'Listen'}
          icon={reading ? ICONS.stop : ICONS.listen}
          onPress={toggle}
        />
      ) : null}
      {onAskAgain ? <Key label="Ask again" icon={ICONS.again} onPress={onAskAgain} /> : null}
    </View>
  );
}

/**
 * The reply's signature: the Bot small beside the time. The newest reply has
 * its keys out; an older one brings them out when tapped.
 */
export function ReplyFoot({ botId, at, open, onOpen, ...keys }: {
  id: string;
  text: string;
  voice?: ReplyVoice;
  callActive?: boolean;
  onAskAgain?: () => void;
  botId?: string;
  at?: number;
  open: boolean;
  onOpen: () => void;
}) {
  const time = at ? formatClockTime(at, 'numeric') : undefined;
  const who = (
    <>
      <BotFigureAt botId={botId} size={28} />
      {time ? (
        <Text variant="caption" color="tertiary" style={styles.time}>
          {time}
        </Text>
      ) : null}
    </>
  );
  return (
    <View style={styles.foot}>
      {open ? (
        <View style={styles.who}>{who}</View>
      ) : (
        <PressableScale
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={time ? `Show reply actions, ${time}` : 'Show reply actions'}
          style={styles.who}>
          {who}
        </PressableScale>
      )}
      {open ? <Keys {...keys} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  foot: { flexDirection: 'row', alignItems: 'center', minHeight: 44, marginTop: 2 },
  who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  time: { flexShrink: 1, fontSize: 13.5 },
  keys: { flexDirection: 'row', marginRight: -11 },
  key: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
