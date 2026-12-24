import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import type { BotCrestTone } from '@/lib/bot-avatar';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { useBotHome } from '@/lib/gateway/bot-home-store';

/** The default Bot of this Gate and the colour Tools is lit in: the accent with no Bot. */
export function useFrontBot() {
  const { activeGateway } = useGateway();
  const roster = useBotRoster();
  const tokens = useTokens();
  const { defaultId } = useBotHome(activeGateway?.id);
  const front =
    roster.gatewayId === activeGateway?.id ? resolveDefaultBot(defaultId, roster.bots) : undefined;
  const crest = useBotCrest(front?.id ?? '', front?.displayName);
  const tone: BotCrestTone = front ? crest.tone : { from: tokens.accent, to: tokens.accentDeep };
  return { front, tone };
}
