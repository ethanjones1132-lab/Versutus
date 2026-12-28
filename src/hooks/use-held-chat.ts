/** Whether the desk has the open chat, so the phone reads along instead of writing. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { useDeskWork } from '@/hooks/use-desk-work';
import { folderMemory } from '@/lib/work/folder-memory';
import type { Desk, HeldSend, Work } from '@/lib/work/work';

const HELD_MS = 4_000;

export type HeldChat = {
  state: HeldSend['state'] | null;
  /** What the PC last said about this chat at the desk, for the header. */
  desk?: Desk;
  /** "Continue anyway", offered only when the PC can't tell. */
  anyway?: () => void;
};

export function useHeldChat({
  active,
  sessionId,
  backendId,
}: {
  active: boolean;
  sessionId?: string;
  backendId?: string;
}): HeldChat {
  const { activeGateway, heldSend, clearHeldSend, continueAnyway, reloadHistory } = useGateway();
  useSyncExternalStore(folderMemory.subscribe, folderMemory.getVersion, folderMemory.getVersion);
  const [fast, setFast] = useState(false);
  const work = useDeskWork(active, fast ? HELD_MS : undefined);
  const gatewayId = activeGateway?.id;
  const deskOf = (read: Work | null, id: string) =>
    read?.chats.find((chat) => chat.id === id && (!backendId || chat.backendId === backendId))?.desk;
  const desk = sessionId ? deskOf(work, sessionId) : undefined;
  const refused = heldSend && heldSend.sessionId === sessionId ? heldSend.state : undefined;
  const accepted = Boolean(gatewayId && sessionId && folderMemory.anyway(gatewayId, sessionId));
  const state = !sessionId ? null
    : desk === 'open' || desk === 'working' ? 'open'
      : desk === 'maybe' && !accepted ? 'maybe'
        : refused ?? null;
  if (fast !== (state !== null)) setFast(state !== null);

  // A refusal lasts until a read made after it shows the desk has let go.
  const mark = useRef<{ send: HeldSend; work: Work | null } | null>(null);
  useEffect(() => {
    if (!heldSend) {
      mark.current = null;
      return;
    }
    if (mark.current?.send !== heldSend) {
      mark.current = { send: heldSend, work };
      return;
    }
    if (!work || work === mark.current.work) return;
    const row = work.chats.find((chat) => chat.id === heldSend.sessionId);
    if (row && !row.desk) clearHeldSend();
  });

  const held = state !== null && active;
  useEffect(() => {
    if (!held) return;
    const timer = setInterval(() => void reloadHistory?.().catch(() => undefined), HELD_MS);
    return () => clearInterval(timer);
  }, [held, reloadHistory]);

  return {
    state,
    ...(desk ? { desk } : {}),
    ...(state === 'maybe' && sessionId ? { anyway: () => continueAnyway(sessionId) } : {}),
  };
}
