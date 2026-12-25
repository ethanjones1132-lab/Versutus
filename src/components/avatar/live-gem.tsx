import { useReducedMotion, useSharedValue } from 'react-native-reanimated';

import { FaceLayer } from '@/components/avatar/face-layer';
import { STONE_FPS, StoneStage } from '@/components/avatar/stone-stage';
import { useFaceTracks } from '@/components/avatar/use-face-tracks';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { useBotLook } from '@/hooks/use-bot-look';
import { figureAnimationPlan, type FigureMood } from '@/lib/avatar/figure-motion';

type LiveGemProps = {
  botId: string;
  name?: string;
  size: number;
  /** Its page is in front, so the light inside it may move. */
  active: boolean;
  mood?: FigureMood;
};

/** A page's one live stone. Where a phone is too slow for it, the still one. */
export function LiveGem({ mood = 'idle', ...props }: LiveGemProps) {
  if (STONE_FPS > 0) return <Live key={props.botId} mood={mood} {...props} />;
  return <BotAvatar botId={props.botId} name={props.name} size={props.size} mood={mood} />;
}

function Live({ botId, name, size, active, mood }: LiveGemProps & { mood: FigureMood }) {
  const look = useBotLook(botId, name);
  const reducedMotion = useReducedMotion();
  const plan = figureAnimationPlan({ animated: true, animationActive: active, reducedMotion, size, mood, face: look.face });
  const tracks = useFaceTracks({ plan, seed: botId, mood });
  const lamp = useSharedValue(1);
  const level = useSharedValue(0);
  return (
    <StoneStage look={look} size={size} active={active} on={lamp} joy={tracks.joy} tiltX={level} tiltY={level}>
      <FaceLayer look={look} size={size} tracks={tracks} />
    </StoneStage>
  );
}
