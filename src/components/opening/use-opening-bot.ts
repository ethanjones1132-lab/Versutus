import { useCallback, useEffect, useMemo, useState } from 'react';

import type { WaitingItem } from '@/lib/activity/bot-state';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { saveDefaultBot, useBotHome, useBotHomeAsked } from '@/lib/gateway/bot-home-store';
import type { PublicBot } from '@/lib/gateway/bots';
import { botReportedRoutable } from '@/lib/gateway/roster-tap';
import type { ConnectionStatus } from '@/lib/gateway/types';

const SAID_MS = 2600;

/**
 * Who stands in the light on the opening. Everything you chose here belongs to
 * one Gate: a switch starts again from that Gate's own default.
 */
export function useOpeningBot(input: {
  gatewayId?: string;
  bots: readonly PublicBot[];
  provisional?: readonly PublicBot[];
  loading: boolean;
  status: ConnectionStatus;
  waiting: readonly WaitingItem[];
}) {
  const { gatewayId, bots, loading, status, waiting } = input;
  const { defaultId } = useBotHome(gatewayId);
  const asked = useBotHomeAsked();
  const [choice, setChoice] = useState<{ gatewayId?: string; picked?: string; tray: boolean; said?: string }>({
    tray: false,
  });
  const mine = choice.gatewayId === gatewayId ? choice : { tray: false, picked: undefined, said: undefined };

  const ready = useMemo(() => bots.filter(botReportedRoutable), [bots]);
  const home = resolveDefaultBot(defaultId, bots);
  // Neither this device nor the Gate has said who the Bots are yet.
  const pending = !asked || (bots.length === 0 && loading && status !== 'disconnected');
  const trayOpen = mine.tray && waiting.length > 0;
  const asking = trayOpen ? bots.find((bot) => bot.id === waiting[0]?.botId) : undefined;
  const provisional = input.provisional?.find(bot => bot.id === (mine.picked ?? defaultId));
  const front = pending ? provisional : (asking ?? ready.find((bot) => bot.id === mine.picked) ?? home);

  const pick = useCallback((botId: string) => setChoice({ gatewayId, picked: botId, tray: false }), [gatewayId]);
  const goHome = useCallback(() => setChoice({ gatewayId, tray: false }), [gatewayId]);
  // Opening a question brings whoever asked it forward; closing it brings your default back.
  const setTray = useCallback((open: boolean) => setChoice({ gatewayId, tray: open }), [gatewayId]);
  const makeDefault = useCallback(
    async (bot: PublicBot) => {
      if (!gatewayId) return;
      const kept = await saveDefaultBot(gatewayId, bot.id);
      const said = kept ? `${bot.displayName} now opens first` : 'This phone could not keep that choice';
      setChoice((was) => (was.gatewayId === gatewayId ? { ...was, said } : was));
    },
    [gatewayId],
  );
  // The last answer shuts the tray: the next question waits to be tapped.
  if (mine.tray && waiting.length === 0) setChoice({ ...choice, tray: false });
  const said = mine.said;
  useEffect(() => {
    if (!said) return undefined;
    const timer = setTimeout(() => setChoice((was) => ({ ...was, said: undefined })), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);

  return {
    front,
    /** Known before the Bots are: this Gate's saved choice. */
    botId: front?.id ?? (pending ? defaultId : undefined),
    pending,
    isDefault: front?.id === home?.id || (pending && front?.id === defaultId),
    home,
    ready,
    trayOpen,
    said,
    pick,
    goHome,
    setTray,
    makeDefault,
  };
}
