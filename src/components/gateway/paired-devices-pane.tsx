import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { Button, ConfirmSheet, ErrorCard, RowGroup, RowGroupRow, Skeleton, Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { useTokens } from '@/hooks/use-tokens';
import {
  applyPairedDevicesRead,
  EMPTY_PAIRED_DEVICES,
  pairedDevicesListCopy,
  pairedDevicesReadFromUnknown,
  pairedDevicesVisibleOn,
  phoneRows,
  type PairedDevicesRead,
  type PairedDevicesState,
} from '@/lib/gateway/paired-devices';

/**
 * Devices that hold a token on this Gate. The token itself is never shown.
 * An active device can be revoked from a trailing button gated by a
 * destructive ConfirmSheet that calls `device.revoke` and refreshes the
 * list so the row drops to "revoked" without a remount.
 */
export function PairedDevicesPane() {
  const { status, gatewayRequest, activeGateway, deviceId } = useGateway();
  const tokens = useTokens();
  // The time the list was read: what "just now" is measured from.
  const [readAt, setReadAt] = useState(0);
  const [state, setState] = useState<PairedDevicesState & { gatewayId?: string }>(EMPTY_PAIRED_DEVICES);
  // The thrown message from the device.list read, kept for the ErrorCard
  // cause — a junk envelope parses as a failed read with no throw and falls
  // back to the lib's honest copy (same contract toolsets-section uses).
  const [error, setError] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<string | null>(null);
  const [revokePending, setRevokePending] = useState(false);
  // The in-flight revoke, in a ref: two confirms inside one frame come off
  // the same rendered closure, and `setRevokePending` has not landed yet, so
  // the state read alone cannot tell the second press from the first.
  const revokePendingRef = useRef(false);
  const gatewayId = activeGateway?.id;
  const visible =
    status === 'connected' && !!gatewayId && pairedDevicesVisibleOn({ kind: activeGateway?.kind });

  const load = useCallback(async () => {
    if (!visible || !gatewayId) return;
    const fold = (read: PairedDevicesRead) => {
      setState((previous) => {
        const base = previous.gatewayId === gatewayId ? previous : EMPTY_PAIRED_DEVICES;
        return { ...applyPairedDevicesRead(base, read), gatewayId };
      });
    };
    try {
      const payload = await gatewayRequest('device.list');
      const read = pairedDevicesReadFromUnknown(payload);
      fold(read);
      if (read.ok) setError(null);
      setReadAt(Date.now());
    } catch (caught) {
      fold({ ok: false });
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }, [gatewayId, gatewayRequest, visible]);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load, visible]);

  const executeRevoke = useCallback(async () => {
    const target = revokeTarget;
    // A second confirm while the write is in flight is not a second revoke.
    // The ref, not the state: two taps inside one frame both come off this
    // same closure, and `setRevokePending` has not re-rendered anything yet.
    if (!target || revokePendingRef.current) return;
    revokePendingRef.current = true;
    setRevokePending(true);
    setRevokeError(null);
    try {
      await gatewayRequest('device.revoke', { deviceId: target });
      setRevokeTarget(null);
      void load();
    } catch (caught) {
      // device.revoke throws on unknown ids and scope mismatches. Keep the
      // sheet open and name the Gate's reason so the operator can retry —
      // no local optimistic mutation.
      setRevokeError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      revokePendingRef.current = false;
      setRevokePending(false);
    }
  }, [gatewayRequest, load, revokeTarget]);

  if (!visible) return null;

  const shown = state.gatewayId === gatewayId ? state : EMPTY_PAIRED_DEVICES;
  const copy = pairedDevicesListCopy(shown);

  return (
    <>
      <SectionHead title="Paired phones" />
      {!shown.loaded && !shown.failed ? (
        <>
          <Skeleton width="90%" height={44} />
          <Skeleton width="76%" height={44} />
        </>
      ) : null}
      {/* Any failure — first-read or stale re-read — surfaces through the
          ErrorCard with the kept message (or the lib copy when the envelope
          failed without a throw); the standalone copy is for the empty claim. */}
      {shown.failed ? (
        <ErrorCard
          cause={error ?? copy ?? 'Paired devices could not be read.'}
          affected="Paired devices on this Gate"
          next={
            shown.loaded
              ? 'Retry to refresh — the list below is the last good read.'
              : 'Retry, or check the Gate log for the failing call.'
          }
          onRetry={() => void load()}
        />
      ) : null}
      {!shown.failed && copy ? (
        <Text variant="caption" color="secondary">
          {copy}
        </Text>
      ) : null}
      {shown.devices.length > 0 ? (
        <RowGroup>
          {phoneRows(shown.devices, deviceId, readAt).map((row) => (
            <RowGroupRow
              key={row.deviceId}
              title={row.title}
              subtitle={row.subtitle}
              subtitleLines={2}
              icon={{ ios: 'iphone', android: 'smartphone', web: 'smartphone' }}
              trailing={
                !row.revoked ? (
                  <Button
                    label="Remove"
                    variant="ghost"
                    size="sm"
                    colors={{ fill: 'transparent', ink: tokens.statusDisconnected }}
                    style={styles.remove}
                    onPress={() => {
                      setRevokeError(null);
                      setRevokeTarget(row.deviceId);
                    }}
                    accessibilityHint="Opens a confirmation, then removes this device's token from the Gate. Other paired devices keep working."
                  />
                ) : null
              }
            />
          ))}
        </RowGroup>
      ) : null}
      <ConfirmSheet
        visible={revokeTarget !== null}
        title="Remove phone?"
        message={revokeError || "This device's token will be removed from the Gate. Any other paired device keeps working."}
        confirmLabel="Remove"
        danger
        onCancel={() => {
          setRevokeTarget(null);
          setRevokeError(null);
        }}
        onConfirm={executeRevoke}
        busy={revokePending}
      />
    </>
  );
}

const styles = StyleSheet.create({
  remove: { minHeight: 44 },
});
