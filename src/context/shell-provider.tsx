/**
 * The shell, above the screens: leaving a page does not end it.
 *
 * One store per Gate. Screens read it through `useShell()`, which subscribes to
 * the store itself, so a new frame redraws only what draws the shell.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { createShellSession, type ShellLink, type ShellSession, type ShellState } from '@/lib/terminal/shell-session';

function createEntry(id: string | null, credential?: string) {
  let value: ShellLink = { url: '', connected: false, foreground: false, waitable: false };
  const listeners = new Set<() => void>();
  const link = {
    get: () => value,
    set: (next: Partial<ShellLink>) => {
      value = { ...value, ...next };
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return { id, credential, link, store: createShellSession({ gatewayId: id, link }) };
}

const ShellContext = createContext<ShellSession | null>(null);

export type Shell = ShellState & Pick<ShellSession, 'open' | 'send' | 'resize' | 'end' | 'history' | 'dismiss'>;

export function useShell(): Shell {
  const store = useContext(ShellContext);
  if (!store) throw new Error('useShell needs a ShellProvider above it');
  const state = useSyncExternalStore(store.subscribe, store.getState, store.getState);
  const { open, send, resize, end, history, dismiss } = store;
  return { ...state, open, send, resize, end, history, dismiss };
}

export function ShellProvider({ children }: { children?: ReactNode }) {
  const { activeGateway, status, activeManifest } = useGateway();
  const foreground = useAppForeground();
  const gatewayId = activeGateway?.id ?? null;
  const [entry, setEntry] = useState(() => createEntry(gatewayId, activeGateway?.token));
  // A disconnect is not a Gate switch: the same profile comes back. Swapped
  // while rendering, so no frame shows one Gate's shell under another.
  if ((gatewayId === null && status === 'disconnected' && entry.id !== null) ||
      (gatewayId && (gatewayId !== entry.id || activeGateway?.token !== entry.credential))) setEntry(createEntry(gatewayId, activeGateway?.token));

  useEffect(() => () => entry.store.leave(), [entry]);

  const here = gatewayId !== null && gatewayId === entry.id;
  const url = here ? activeGateway?.url : undefined;
  const token = here ? activeGateway?.token : undefined;
  const connected = here && status === 'connected';
  const waitable = here && Boolean(activeManifest?.endpoints?.terminalSessions);

  // A layout effect, so a screen's own effect already reads the new link.
  useLayoutEffect(() => {
    entry.link.set({ ...(url === undefined ? {} : { url, token }), connected, foreground, waitable });
  }, [entry, url, token, connected, foreground, waitable]);

  return <ShellContext.Provider value={entry.store}>{children}</ShellContext.Provider>;
}
