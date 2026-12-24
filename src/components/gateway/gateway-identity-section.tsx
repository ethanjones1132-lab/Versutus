import { StyleSheet } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { ListRow, RowGroup, Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import {
  gatewayIdentityRows,
  gatewayIdentityUnknownNote,
} from '@/lib/gateway/gateway-identity';

/**
 * Which Gate you are connected to. Display only — the connected manifest is
 * already held on the gateway context, so this block reads it with no new
 * fetch. An older Gate that omits fields degrades to an honest unknown note,
 * never a blank block.
 */
export function GatewayIdentitySection() {
  const { status, activeGateway, activeManifest } = useGateway();
  const gatewayId = activeGateway?.id;
  const visible = status === 'connected' && !!gatewayId;

  if (!visible) return null;

  const rows = gatewayIdentityRows(activeManifest);
  const note = gatewayIdentityUnknownNote(activeManifest);

  return (
    <>
      <SectionHead title="Gateway identity" />
      <RowGroup>
        {rows.map((row) => (
          <ListRow
            key={row.label}
            title={row.value}
            subtitle={row.label}
            subtitleLines={3}
            style={styles.row}
          />
        ))}
      </RowGroup>
      {note ? (
        <Text variant="caption" color="secondary">
          {note}
        </Text>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 14 },
});
