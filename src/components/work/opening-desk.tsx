/** The opening's card for work happening at the desk. Nothing live, no card. */
import { useMemo } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { useDeskWork } from '@/hooks/use-desk-work';
import { useOpenChat } from '@/hooks/use-open-chat';
import { useSessionLabels } from '@/hooks/use-session-labels';
import { mergeWorkChats } from '@/lib/gateway/all-chats';
import { atDesk, withBots } from '@/lib/work/work';
import { DeskCard } from '@/components/work/desk-card';

const stay = () => undefined;

export function OpeningDesk({
  bots,
  active,
  onMore,
}: {
  bots: { id: string; backendId?: string | null }[];
  active: boolean;
  onMore: () => void;
}) {
  const { activeGateway } = useGateway();
  const work = useDeskWork(active);
  const { labels } = useSessionLabels();
  const open = useOpenChat(stay);
  const live = useMemo(
    () => (activeGateway?.id && work
      ? atDesk(mergeWorkChats([], withBots(work.chats, bots), labels, activeGateway.id))
      : []),
    [activeGateway?.id, work, bots, labels],
  );
  if (live.length === 0) return null;
  return <DeskCard chat={live[0]} onOpen={(chat) => void open(chat)} more={live.length - 1} onMore={onMore} />;
}
