import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { BaseSheet, Button, Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { useTools } from '@/context/tools-provider';
import { MAX_SEND_BYTES, type Picked, pickFile, pickPhoto, SendRefused, sendToFolder } from '@/lib/files/send';
import { sizeOf } from '@/lib/tools/health';
import { AddFolder } from './button-sheet';
import { SHEET_PAD } from './tool-controls';

const TOO_BIG = 'That is over 25 MB, so it can’t be sent.';

/** A photo or file from the phone into one of My folders. */
export function SendSheet({
  tone,
  onSent,
  onClose,
}: {
  tone?: { from: string; to: string };
  onSent: (line: string) => void;
  onClose: () => void;
}) {
  const t = useTools();
  const { gatewayFetch } = useGateway();
  const [file, setFile] = useState<Picked>();
  const [chosen, choose] = useState<string>();
  const [sending, setSending] = useState(false);
  const [error, fail] = useState('');
  const stop = useRef<AbortController | null>(null);
  // Closing the sheet, or a switch of Gate, ends the send with it.
  useEffect(() => () => stop.current?.abort(), []);
  const into = t.mine.find((folder) => folder.environmentId === chosen) ?? t.mine[0];

  const pick = (from: () => Promise<Picked | null>) => async () => {
    fail('');
    try {
      const next = await from();
      if (!next) return;
      if (next.size > MAX_SEND_BYTES) {
        setFile(undefined);
        fail(TOO_BIG);
      } else setFile(next);
    } catch {
      fail('Couldn’t open that on the phone.');
    }
  };

  const send = async () => {
    if (!file || !into || stop.current) return;
    if (!t.connected) return fail(t.offline);
    const controller = new AbortController();
    stop.current = controller;
    setSending(true);
    fail('');
    let bytes: Uint8Array | undefined;
    try {
      bytes = await file.read();
      if (bytes.length > MAX_SEND_BYTES) return fail(TOO_BIG);
      if (controller.signal.aborted) return fail('Stopped. Nothing was sent.');
      const saved = await sendToFolder(gatewayFetch, into.environmentId, file.name, bytes, controller.signal);
      onSent(`Sent to ${saved.folder} as ${saved.name}`);
    } catch (caught) {
      fail(
        controller.signal.aborted
          ? 'Stopped. If it had already arrived, it is in the folder.'
          : caught instanceof SendRefused
            ? caught.message
            : bytes
              ? 'Couldn’t tell whether it arrived. Look in the folder before sending it again.'
              : 'Couldn’t read that from the phone. Choose it again.',
      );
    } finally {
      stop.current = null;
      setSending(false);
    }
  };

  return (
    <BaseSheet flush title="Send to PC" tone={tone} visible onClose={onClose}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        {t.mine.length === 0 ? (
          <>
            <Text color="secondary">It goes into one of My folders. Add one first.</Text>
            <AddFolder />
          </>
        ) : !file ? (
          <>
            <Button label="Choose a photo" variant="secondary" onPress={pick(pickPhoto)} />
            <Button label="Choose a file" variant="secondary" onPress={pick(pickFile)} />
          </>
        ) : (
          <>
            <View>
              <Text numberOfLines={2}>{file.name}</Text>
              <Text color="secondary" variant="caption">{sizeOf(file.size)}</Text>
            </View>
            <View accessibilityRole="radiogroup">
              <Text color="secondary" variant="caption">Into</Text>
              {t.mine.map((folder) => {
                const on = folder.environmentId === into?.environmentId;
                return (
                  <Pressable
                    key={folder.environmentId}
                    testID={folder.label}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on, disabled: sending }}
                    disabled={sending}
                    onPress={() => choose(folder.environmentId)}
                    style={styles.folder}
                  >
                    <Text numberOfLines={1} style={styles.name}>{folder.label}</Text>
                    {on ? <Text style={{ color: tone?.from }}>✓</Text> : null}
                  </Pressable>
                );
              })}
            </View>
            {sending ? (
              <>
                <Text color="secondary">Sending…</Text>
                <Button label="Stop" variant="secondary" onPress={() => stop.current?.abort()} />
              </>
            ) : (
              <>
                <Button label="Send" onPress={send} />
                <Button label="Choose something else" variant="ghost" onPress={() => { fail(''); setFile(undefined); }} />
                <Text color="secondary" variant="caption">A file with the same name is kept; yours gets a number.</Text>
              </>
            )}
          </>
        )}
        {error ? <Text color="statusDisconnected">{error}</Text> : null}
      </ScrollView>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 12, paddingHorizontal: SHEET_PAD, paddingBottom: 20 },
  folder: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { flex: 1 },
});
