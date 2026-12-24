import { PairingPanel } from '@/components/pairing-panel';
import { BaseSheet } from '@/components/ui';
import type { PairingDetails } from '@/lib/gateway/types';

export function PairingSheet({
  visible,
  deviceId,
  pairingDetails,
  onDismiss,
}: {
  visible: boolean;
  deviceId: string;
  pairingDetails?: PairingDetails | null;
  onDismiss?: () => void;
}) {
  if (!visible) return null;

  return (
    <BaseSheet
      visible={visible}
      title="Pairing required"
      onClose={onDismiss}
      closeLabel="Dismiss"
      position="top"
    >
      <PairingPanel deviceId={deviceId} pairingDetails={pairingDetails} />
    </BaseSheet>
  );
}
