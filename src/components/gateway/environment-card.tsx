import { useState } from 'react';

import { EnvironmentActionsSheet } from '@/components/gateway/environment-actions-sheet';
import { HealthDot } from '@/components/gateway/health-dot';
import { RowGroupRow } from '@/components/ui';
import { environmentRunBudgetLine, environmentTroubleLine } from '@/lib/gateway/entity-actions';
import { agentName } from '@/lib/gateway/on-this-pc';
import type { EnvironmentSnapshot } from '@/lib/gateway/environment-types';

export type EnvironmentCardProps = {
  environment: EnvironmentSnapshot;
  onCheck: () => void;
  onStart: () => void;
  onStop: () => void;
  onRun: () => void;
  onEdit: () => void;
  onRemove: () => void;
};

/** The Gate's states in plain words; one it adds later reads as itself. */
const STATE_WORDS: Record<string, string> = {
  ready: 'Ready',
  busy: 'Working',
  stopped: 'Stopped',
  disabled: 'Turned off',
  not_installed: 'Not installed on this PC',
  incompatible: 'This version isn’t supported',
  degraded: 'Not working properly',
};

/** One agent as a row; what it is and what can be done with it are in the sheet. */
export function EnvironmentCard({ environment, onCheck, onStart, onStop, onRun, onEdit, onRemove }: EnvironmentCardProps) {
  const [actionsVisible, setActionsVisible] = useState(false);
  const { state } = environment;
  const name = agentName(environment);
  const protocol = environment.probe?.protocol ?? environment.protocolPreference.join(', ');
  const version = environment.probe?.cliVersion ? ` ${environment.probe.cliVersion}` : '';

  return (
    <>
      <RowGroupRow
        title={name}
        subtitle={STATE_WORDS[state] ?? state.replaceAll('_', ' ')}
        subtitleLines={2}
        icon={{ ios: 'terminal', android: 'terminal', web: 'terminal' }}
        trailing={
          state === 'ready' || state === 'busy' ? (
            <HealthDot ok />
          ) : state === 'degraded' || state === 'incompatible' ? (
            <HealthDot ok={false} />
          ) : null
        }
        onPress={() => setActionsVisible(true)}
      />
      <EnvironmentActionsSheet
        visible={actionsVisible}
        label={name}
        about={[
          environmentTroubleLine(environment),
          `${environment.adapterId}${version} · ${protocol}`,
          `${environment.workspacePolicy.defaultSandbox} · ${environment.workspacePolicy.defaultRoot}`,
          environment.providerRefs.length > 0
            ? `Bound providers: ${environment.providerRefs.join(', ')}`
            : 'Uses its own credentials — no Gate provider bound.',
          environmentRunBudgetLine(environment),
          'Interactive operations require desktop presence.',
        ]}
        onClose={() => setActionsVisible(false)}
        onCheck={onCheck}
        onStart={onStart}
        onStop={onStop}
        onRun={onRun}
        onEdit={onEdit}
        onRemove={onRemove}
      />
    </>
  );
}
