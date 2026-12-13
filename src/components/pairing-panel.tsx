import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { DeviceIdRow } from '@/components/device-id-row';
import { Card, PressableScale, Text, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import type { PairingDetails } from '@/lib/gateway/types';
import { haptics } from '@/lib/haptics';
import { useGateway } from '@/context/gateway-provider';

// One kind per row: the list and approve commands used to share 'cmd', so
// copying either lit "Copied" on both rows. The device id keeps 'id', the kind
// DeviceIdRow reports.
type CopyKind = 'id' | 'cmdList' | 'cmdApprove';

type CopyRowProps = {
  label: string;
  value: string;
  copied: CopyKind | null;
  kind: CopyKind;
  onCopy: (text: string, kind: CopyKind) => void;
};

function CopyRow({ label, value, copied, kind, onCopy }: CopyRowProps) {
  return (
    <View style={styles.step}>
      <Text variant="caption" color="secondary">
        {label}
      </Text>
      <PressableScale style={styles.copyRow} onPress={async () => {
        await haptics.light();
        void onCopy(value, kind);
      }}>
        <Text variant="mono" style={styles.copyValue} numberOfLines={2}>
          {value}
        </Text>
        <Text variant="caption" color={copied === kind ? 'accent' : 'tertiary'}>
          {copied === kind ? 'Copied' : 'Copy'}
        </Text>
      </PressableScale>
    </View>
  );
}

export function PairingPanel({
  deviceId,
  pairingDetails,
}: {
  deviceId: string;
  pairingDetails?: PairingDetails | null;
}) {
  const tokens = useTokens();
  const { submitPairingCode } = useGateway();
  const [code, setCode] = useState('');
  const [codeMessage, setCodeMessage] = useState('');
  const [submittingCode, setSubmittingCode] = useState(false);
  const [copied, setCopied] = useState<CopyKind | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gatePairing = pairingDetails?.remediationHint?.includes('node gate/cli.mjs') ?? false;
  const approveCommand = pairingDetails?.requestId && /^[A-Za-z0-9_-]+$/.test(pairingDetails.requestId)
    ? gatePairing
      ? `node gate/cli.mjs pair approve ${pairingDetails.requestId}`
      : `openclaw devices approve ${pairingDetails.requestId}`
    : gatePairing
      ? 'node gate/cli.mjs pair approve <requestId>'
      : 'openclaw devices approve <requestId>';

  const copyText = useCallback(async (text: string, kind: CopyKind) => {
    await Clipboard.setStringAsync(text);
    await haptics.light();
    // The newest copy owns the reset: a second copy inside the 2 s window used
    // to be cleared early by the first timer, and a timer left running past
    // unmount called setState on a gone component.
    if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    setCopied(kind);
    resetTimerRef.current = setTimeout(() => {
      resetTimerRef.current = null;
      setCopied(null);
    }, 2000);
  }, []);

  const submitCode = useCallback(async () => {
    const normalizedCode = code.replace(/[\s-]/g, '').toUpperCase();
    if (!normalizedCode) {
      setCodeMessage('Enter the code printed by the Gate.');
      return;
    }
    setSubmittingCode(true);
    setCodeMessage('');
    try {
      const result = await submitPairingCode(normalizedCode);
      if (result.status === 'code-rejected') {
        setCodeMessage('Wrong or expired code — ask the Gate to run pair open again.');
      } else if (result.status === 'granted') {
        setCodeMessage('Code accepted. Connecting…');
      }
    } catch {
      setCodeMessage('Could not check the code. Check the Gate connection and try again.');
    } finally {
      setSubmittingCode(false);
    }
  }, [code, submitPairingCode]);

  useEffect(
    () => () => {
      if (resetTimerRef.current !== null) clearTimeout(resetTimerRef.current);
    },
    [],
  );

  return (
    <Card
      padding={Spacing.three}
      style={[
        styles.panel,
        {
          borderColor: tokens.accent,
          borderWidth: StyleSheet.hairlineWidth * 2,
          borderRadius: Radius.lg,
        },
      ]}>
      <Text variant="headline">Approve this phone on your PC</Text>
      <Text color="secondary">
        On your PC, open http://localhost:8760/pair and click Approve.
      </Text>
      <Text color="tertiary" variant="caption">
        Or run: node gate/cli.mjs pair list
      </Text>
      {gatePairing ? (
        <View style={styles.step}>
          <Text variant="caption" color="secondary">Paste the code printed by the Gate (e.g. ABCD-2345)</Text>
          <TextField
            accessibilityLabel="Pairing code printed by the Gate"
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!submittingCode}
            onChangeText={setCode}
            placeholder="ABCD-2345"
            value={code}
          />
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Submit pairing code"
            onPress={() => void submitCode()}
            disabled={submittingCode}>
            <Text variant="caption" color="secondary">{submittingCode ? 'Checking…' : 'Submit code'}</Text>
          </PressableScale>
          {codeMessage ? <View accessibilityRole="alert" accessibilityLabel={codeMessage}><Text color="secondary" variant="caption">{codeMessage}</Text></View> : null}
        </View>
      ) : null}

      <View style={styles.steps}>
        <View style={styles.step}>
          <Text variant="caption" color="accent">
            1
          </Text>
          <CopyRow
            label="List pending devices"
            value={gatePairing ? 'node gate/cli.mjs pair list' : 'openclaw devices list'}
            copied={copied}
            kind="cmdList"
            onCopy={copyText}
          />
        </View>

        <View style={styles.step}>
          <Text variant="caption" color="accent">
            2
          </Text>
          <CopyRow
            label="Approve this device"
            value={approveCommand}
            copied={copied}
            kind="cmdApprove"
            onCopy={copyText}
          />
          {!pairingDetails?.requestId ? (
            <Text color="tertiary" variant="caption">
              Use the request id shown by the list command.
            </Text>
          ) : null}
        </View>

        <View style={styles.step}>
          <Text variant="caption" color="accent">
            3
          </Text>
          <DeviceIdRow
            deviceId={deviceId}
            copied={copied === 'id' ? 'id' : null}
            onCopy={(text) => void copyText(text, 'id')}
          />
        </View>
      </View>

      <Text color="tertiary" variant="caption">
        Connection will resume automatically after approval.
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: Spacing.two,
  },
  steps: {
    gap: Spacing.three,
  },
  step: {
    gap: Spacing.one,
  },
  copyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    paddingVertical: Spacing.one,
  },
  copyValue: {
    flex: 1,
  },
});
