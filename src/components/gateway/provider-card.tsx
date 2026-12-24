import { useState } from 'react';

import { HealthDot } from '@/components/gateway/health-dot';
import { ProviderActionsSheet } from '@/components/gateway/provider-actions-sheet';
import { RowGroupRow } from '@/components/ui';
import type { ProviderSnapshot } from '@/lib/gateway/provider-types';
import { providerUiState } from '@/lib/gateway/provider-state';

export type ProviderCardProps = {
  snapshot: ProviderSnapshot;
  onCheck: () => void;
  onRefresh: () => void;
  onDisconnect: () => void;
  onDisable: () => void;
  onDelete: () => void;
  onSetKey: () => void;
  onAuthorize: () => void;
  onEnable: () => void;
  onRename: (nextLabel: string) => Promise<void> | void;
};

/** The states that are the provider being broken now, not merely unfinished. */
const BROKEN = ['Unavailable', 'Local service offline', 'Access denied', 'Needs sign-in'];

/** One provider as a row; what can be done with it is in the sheet the row opens. */
export function ProviderCard(props: ProviderCardProps) {
  const { snapshot } = props;
  const [actionsVisible, setActionsVisible] = useState(false);
  const state = providerUiState(snapshot);
  const words =
    state === 'Not configured' ? (snapshot.mode === 'oauth' ? 'Needs sign-in' : 'Needs a key') : state;

  const modelCount = snapshot.catalog.models.length;
  const models = `${modelCount} model${modelCount === 1 ? '' : 's'}`;
  const catalogNote =
    snapshot.catalog.state === 'unavailable'
      ? 'no catalog yet'
      : `${models} · ${snapshot.catalog.source === 'live' ? 'live' : 'last known good'}`;

  return (
    <>
      <RowGroupRow
        title={snapshot.label}
        subtitle={state === 'Ready' ? `${words} · ${models}` : words}
        subtitleLines={2}
        icon={{ ios: 'cube', android: 'deployed_code', web: 'deployed_code' }}
        trailing={
          state === 'Ready' ? <HealthDot ok /> : BROKEN.includes(state) ? <HealthDot ok={false} /> : null
        }
        onPress={() => setActionsVisible(true)}
      />
      <ProviderActionsSheet
        visible={actionsVisible}
        label={snapshot.label}
        about={[`${snapshot.providerType} · ${catalogNote}`, snapshot.readiness.message ?? '']}
        onClose={() => setActionsVisible(false)}
        onSetKey={props.onSetKey}
        onAuthorize={props.onAuthorize}
        onCheck={props.onCheck}
        onRefresh={props.onRefresh}
        onDisconnect={props.onDisconnect}
        onDisable={props.onDisable}
        onEnable={snapshot.readiness.state === 'disabled' ? props.onEnable : undefined}
        onDelete={props.onDelete}
        onRename={props.onRename}
      />
    </>
  );
}
