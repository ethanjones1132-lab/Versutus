import { useEffect, useState } from 'react';
import { useGateway } from '@/context/gateway-provider';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import type { PublicBot } from '@/lib/gateway/bots';

// Used inside a panel keyed by device scope, so switches reset picks immediately.
export function useToolBots() {
  const { listBots, activeGateway, status } = useGateway();
  const { defaultId } = useBotHome(activeGateway?.id);
  const [bots, setBots] = useState<PublicBot[]>();
  const [error, setError] = useState<string>();
  const [retry, refresh] = useState(0);
  const online = status === 'connected';
  useEffect(() => {
    if (!online) return;
    let live = true;
    void listBots().then(rows => {
      if (!live) return;
      setBots(rows.filter(bot => bot.routable));
      setError(undefined);
    }, reason => {
      if (live) setError(reason instanceof Error ? reason.message : 'Could not read the Bot list.');
    });
    return () => { live = false; };
  }, [online, listBots, retry]);
  return { bots, error, online, retry: () => refresh(n => n + 1), front: resolveDefaultBot(defaultId, bots ?? []) };
}
