import { useCallback, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { HealthDot } from '@/components/gateway/health-dot';
import { SectionHead } from '@/components/tools/section-head';
import { ErrorCard, ListRow, RowGroup, Skeleton, Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import {
  applyDiagnosticsRead,
  EMPTY_DIAGNOSTICS,
  healthCheckRowCopy,
  healthChecksListCopy,
  healthChecksVisibleOn,
  diagnosticsReadFromUnknown,
  type DiagnosticsRead,
  type DiagnosticsState,
} from '@/lib/gateway/diagnostics-read';
import {
  memoryStatusCopy,
  memoryStatusFromUnknown,
  memoryStatusTone,
  type MemoryStatusState,
} from '@/lib/gateway/memory-status';

/** A check's state in plain words; one with no known meaning reads as the Gate said it. */
const WORDS = { success: 'Working', warning: 'Needs attention', danger: 'Not working' } as const;

/**
 * Named checks from GET /health/detailed. This is the gateway's own
 * snapshot, not the phone runtime screen at /gateway/diagnostics.
 */
export function HealthChecksPane() {
  const { status, gatewayRequest, activeGateway } = useGateway();
  const [state, setState] = useState<DiagnosticsState & { gatewayId?: string }>(EMPTY_DIAGNOSTICS);
  // The thrown message from the checks read, kept for the ErrorCard cause —
  // a junk envelope parses as a failed read with no throw and falls back to
  // the lib's honest copy (same contract toolsets-section uses).
  const [error, setError] = useState<string | null>(null);
  // The memory doctor rides the same read as the checks: one on-demand
  // call when the pane loads, folded to one line below. Host-wide — it
  // describes the gateway host's memory, not a single Bot.
  const [memory, setMemory] = useState<{ state?: MemoryStatusState; gatewayId?: string }>({});
  const gatewayId = activeGateway?.id;
  const visible =
    status === 'connected' && !!gatewayId && healthChecksVisibleOn({ kind: activeGateway?.kind });

  const load = useCallback(async () => {
    if (!visible || !gatewayId) return;
    const fold = (read: DiagnosticsRead) => {
      setState((previous) => {
        const base = previous.gatewayId === gatewayId ? previous : EMPTY_DIAGNOSTICS;
        return { ...applyDiagnosticsRead(base, read), gatewayId };
      });
    };
    const foldMemory = (read: unknown) => {
      setMemory({ state: memoryStatusFromUnknown(read), gatewayId });
    };
    try {
      const payload = await gatewayRequest('diagnostics.full');
      const read = diagnosticsReadFromUnknown(payload);
      fold(read);
      if (read.ok) setError(null);
    } catch (caught) {
      fold({ ok: false });
      setError(caught instanceof Error ? caught.message : String(caught));
    }
    // The doctor read rides on its own success/failure — a gateway that
    // does not serve the method renders the unknown line, never silence
    // dressed as healthy.
    try {
      foldMemory(await gatewayRequest('doctor.memory.status', {}));
    } catch (read) {
      foldMemory(read);
    }
  }, [gatewayId, gatewayRequest, visible]);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(timer);
  }, [load, visible]);

  if (!visible) return null;

  const shown = state.gatewayId === gatewayId ? state : EMPTY_DIAGNOSTICS;
  const copy = healthChecksListCopy(shown);

  return (
    <>
      <SectionHead title="Health" />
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
          cause={error ?? copy ?? 'Health checks could not be read.'}
          affected="Health checks on this gateway"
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
      {shown.checks.length > 0 || (memory.gatewayId === gatewayId && memory.state) ? (
        <RowGroup>
          {shown.checks.map((check, index) => {
            const row = healthCheckRowCopy(check);
            const live = row.tone === 'success' || row.tone === 'warning' || row.tone === 'danger';
            const word = row.tone === 'success' || row.tone === 'warning' || row.tone === 'danger' ? WORDS[row.tone] : row.status;
            return (
              <ListRow
                key={`${check.name}:${index}`}
                title={row.title}
                subtitle={row.subtitle ? `${word} · ${row.subtitle}` : word}
                subtitleLines={3}
                trailing={live ? <HealthDot ok={row.tone === 'success'} /> : null}
                style={styles.row}
              />
            );
          })}
          {(() => {
            const memoryState = memory.gatewayId === gatewayId ? memory.state : undefined;
            if (!memoryState) return null;
            const tone = memoryStatusTone(memoryState);
            return (
              <ListRow
                title="Memory"
                subtitle={memoryStatusCopy(memoryState)}
                subtitleLines={4}
                trailing={tone === 'neutral' ? null : <HealthDot ok={tone === 'success'} />}
                style={styles.row}
              />
            );
          })()}
        </RowGroup>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 14 },
});
