import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useBotHome } from '@/lib/gateway/bot-home-store';
import { usePlanReading } from '@/hooks/use-plan-reading';
import { readRecentBots } from '@/lib/gateway/shortcut-donation';
import { glanceOf, type PlanGlance } from '@/lib/usage/glance';
import { planOfModel } from '@/lib/usage/plans';
import { lastWrittenBot, noteBotWritten, subscribeUsage, usageSlot } from '@/lib/usage/reading-store';

/**
 * The plan of the Bot last written to on this PC, else the default Bot's, with
 * its numbers from the shared reading. Read once when the PC connects and again
 * when the drawer opens on an old one; the drawer never waits for the answer.
 */
export function useDrawerPlan(open: boolean): PlanGlance | null {
  const { activeGateway } = useGateway();
  const roster = useBotRoster();
  const gatewayId = activeGateway?.id;
  const { defaultId } = useBotHome(gatewayId);
  const slot = () => usageSlot(gatewayId);
  const last = () => lastWrittenBot(gatewayId);
  const { reading, kept } = useSyncExternalStore(subscribeUsage, slot, slot);
  // Numbers saved last time are shown, and are no reason to skip this run's read.
  usePlanReading(open || !reading || Boolean(kept));
  const written = useSyncExternalStore(subscribeUsage, last, last);

  // What the launcher remembers, for the time before the first send. A send wins.
  useEffect(() => {
    if (!gatewayId) return;
    let live = true;
    void readRecentBots(gatewayId).then((ids) => {
      if (live && ids[0] && !lastWrittenBot(gatewayId)) noteBotWritten(gatewayId, ids[0]);
    });
    return () => {
      live = false;
    };
  }, [gatewayId]);

  const bots = roster.gatewayId === gatewayId ? roster.bots : [];
  const bot = bots.find((item) => item.id === written) ?? resolveDefaultBot(defaultId, bots);
  const picked = bot ? activeGateway?.botModels?.[bot.id] : undefined;
  const planId = bot
    ? planOfModel(
        picked ?? { modelId: bot.model?.default ?? undefined, providerId: bot.model?.provider ?? undefined },
        bot.runtime ?? bot.backendId ?? undefined,
      )
    : null;
  const glance = glanceOf(reading?.plans.find((plan) => plan.id === planId));
  const left = glance?.left;
  const said = glance?.said;
  const id = glance?.planId;
  // The foot is memoised: it must get the same object until the words change.
  return useMemo(
    () => (id !== undefined && left !== undefined && said !== undefined ? { planId: id, left, said } : null),
    [id, left, said],
  );
}
