import { useSyncExternalStore } from 'react';

import {
  applySessionLabel,
  dropSessionLabelsForGateway,
  loadSessionLabels,
  onSessionLabelsCleared,
  saveSessionLabels,
  type SessionLabel,
} from '@/lib/gateway/session-labels';

// One copy of this device's chat names and pins, so a rename shows everywhere.
let labels: Record<string, SessionLabel> = {};
let loading: Promise<void> | null = null;
/** Changes made before the stored copy arrived, to lay over it. */
let early: [string, SessionLabel][] | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function load(): Promise<void> {
  if (loading) return loading;
  early = [];
  loading = loadSessionLabels().then((stored) => {
    labels = (early ?? []).reduce((all, [key, patch]) => applySessionLabel(all, key, patch), stored);
    early = null;
    emit();
  });
  return loading;
}

onSessionLabelsCleared((gatewayId) => {
  labels = dropSessionLabelsForGateway(labels, gatewayId);
  emit();
});

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => {
    listeners.delete(listener);
    // The next screen to ask reads the store afresh.
    if (listeners.size === 0) loading = null;
  };
}

function update(key: string, patch: SessionLabel): void {
  labels = applySessionLabel(labels, key, patch);
  early?.push([key, patch]);
  emit();
  void load().then(() => saveSessionLabels(labels));
}

const snapshot = () => labels;

export function useSessionLabels(): {
  labels: Record<string, SessionLabel>;
  update(key: string, patch: SessionLabel): void;
} {
  return { labels: useSyncExternalStore(subscribe, snapshot, snapshot), update };
}
