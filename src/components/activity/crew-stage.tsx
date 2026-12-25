import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { LiveGem } from '@/components/avatar/live-gem';
import { StandingGem } from '@/components/material/standing-gem';
import { Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import type { ActivitySaid } from '@/lib/activity/summary';
import type { PublicBot } from '@/lib/gateway/bots';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';

/** The page these places were drawn on. The one in front is first; the rest fill in from beside it outward. */
const PAGE = 393;
const FRONT = { size: 98, x: 148, y: 100 };
const PLACES = [
  { size: 58, x: 252, y: 102 },
  { size: 58, x: 84, y: 102 },
  { size: 60, x: 314, y: 94 },
  { size: 56, x: 18, y: 94 },
  { size: 48, x: 88, y: 26 },
  { size: 48, x: 258, y: 32 },
  { size: 44, x: 153, y: 32 },
  { size: 44, x: 207, y: 26 },
  { size: 44, x: 24, y: 34 },
  { size: 44, x: 326, y: 36 },
] as const;
const FLOOR = 246;

/** Every Bot on one floor, the one that matters now in front and lit, and how the day stands under them. */
export function CrewStage({
  bots,
  leadId,
  busy,
  active,
  said,
}: {
  bots: readonly PublicBot[];
  leadId?: string;
  /** The one in front is at work. */
  busy: boolean;
  active: boolean;
  said: ActivitySaid;
}) {
  const { width } = useWindowDimensions();
  const k = Math.min(width, 440) / PAGE;
  const left = (width - PAGE * k) / 2;
  const lead = bots.find((bot) => bot.id === leadId) ?? bots[0];
  const crest = useBotCrest(lead?.id ?? '');
  const rest = bots.filter((bot) => bot.id !== lead?.id).slice(0, PLACES.length);
  return (
    <View>
      {lead ? (
        <View pointerEvents="none" style={{ width, height: FLOOR * k }}>
          {rest
            .map((bot, at) => ({ bot, place: PLACES[at] }))
            // The far row first, so the near one stands in front of it.
            .sort((a, b) => a.place.y + a.place.size - (b.place.y + b.place.size))
            .map(({ bot, place }) => (
              <View
                key={bot.id}
                style={[styles.at, { left: left + place.x * k, top: place.y * k, opacity: 0.42 + (place.size - 44) * 0.022 }]}>
                <StandingGem botId={bot.id} name={bot.displayName} size={place.size * k} pool={0.5} mirror={0.2} />
              </View>
            ))}
          <View
            style={[
              styles.at,
              { left: left + (FRONT.x - 62) * k, top: (FRONT.y - 62) * k, width: (FRONT.size + 124) * k, height: (FRONT.size + 124) * k },
              glow(`radial-gradient(50% 50% at 50% 50%, ${hexAlpha(crest.tone.from, 0.4)} 30%, ${hexAlpha(crest.tone.from, 0.12)} 64%, ${hexAlpha(crest.tone.from, 0)})`),
            ]}
          />
          <View style={[styles.at, { left: left + FRONT.x * k, top: FRONT.y * k }]}>
            <StandingGem botId={lead.id} name={lead.displayName} size={FRONT.size * k} pool={0.95} mirror={0.4}>
              <LiveGem botId={lead.id} name={lead.displayName} size={FRONT.size * k} active={active} mood={busy ? 'thinking' : 'idle'} />
            </StandingGem>
          </View>
        </View>
      ) : null}
      <View accessible accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.said}>
        <Text maxFontSizeMultiplier={1.5} style={styles.line}>
          {said.before}
          <Text maxFontSizeMultiplier={1.5} style={[styles.line, styles.mark]}>{said.mark}</Text>
          {said.after ?? ''}
        </Text>
        {said.under ? <Text color="secondary" style={styles.under}>{said.under}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  at: { position: 'absolute' },
  said: { paddingHorizontal: 24, alignItems: 'center' },
  line: { fontFamily: FontFamily.serif, fontSize: 42, lineHeight: 48, letterSpacing: -0.6, textAlign: 'center', alignSelf: 'stretch' },
  mark: { fontFamily: FontFamily.serifItalic },
  under: { fontSize: 16.5, lineHeight: 23, marginTop: 5, textAlign: 'center', alignSelf: 'stretch' },
});
