import { useEffect } from 'react';
import {
  Easing,
  cancelAnimation,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';

import type { FigureAnimationPlan, FigureMood } from '@/lib/avatar/figure-motion';
import { fnv1a } from '@/lib/bot-avatar';

import type { FaceTracks } from './face-layer';

/** A small, fast, seeded generator: the same Bot keeps the same rhythm. */
function seeded(seed: string): () => number {
  let a = fnv1a(seed) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The life in a face: it blinks on the Bot's own rhythm, looks up and away
 * while it is thinking, and smiles with its eyes when touched. Only the tracks
 * the plan asks for are ever scheduled.
 */
export function useFaceTracks({
  plan,
  seed,
  mood = 'idle',
  wake = false,
  reaction = 0,
}: {
  plan: FigureAnimationPlan;
  seed: string;
  mood?: FigureMood;
  wake?: boolean;
  reaction?: number;
}): FaceTracks & { pulse: SharedValue<number> } {
  const live = plan.live;

  const blink = useSharedValue(plan.blink && wake ? 0.06 : 1);
  const gazeX = useSharedValue(0);
  const gazeY = useSharedValue(0);
  const think = useSharedValue(mood === 'thinking' ? 1 : 0);
  const joy = useSharedValue(0);
  const cycle = useSharedValue(0);
  const pulse = useSharedValue(0);

  // Sparse blinks keep each face alive on the Bot's seeded rhythm. The stage's
  // ambient lamp is shared; a figure does not add a per-row drift loop.
  useEffect(() => {
    if (!live) {
      cancelAnimation(blink);
      blink.set(1);
      return;
    }
    const rand = seeded(seed);
    const span = (lo: number, hi: number) => lo + (hi - lo) * rand();
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (plan.blink) {
      // Idle time belongs to the JS timer queue. Reanimated delays keep a UI
      // worklet alive on every frame, even when the face has nothing to draw.
      const waits = [span(2600, 4200), span(3400, 5600), span(2800, 4800)];
      let phase = 0;
      const close = () =>
        withSequence(
          withTiming(0.06, { duration: 70, easing: Easing.in(Easing.quad) }),
          withTiming(1, { duration: 140, easing: Easing.out(Easing.quad) }),
        );
      const schedule = (delay: number, callback: () => void) => {
        timer = setTimeout(() => {
          timer = undefined;
          if (!cancelled) callback();
        }, delay);
      };
      const scheduleNext = (delay: number) => {
        schedule(delay, () => {
          const double = phase === 2;
          blink.set(double ? withSequence(close(), withDelay(90, close())) : close());
          const duration = double ? 510 : 210;
          phase = (phase + 1) % waits.length;
          scheduleNext(duration + waits[phase]);
        });
      };
      if (wake) {
        schedule(380, () => {
          blink.set(withTiming(1, { duration: 280, easing: Easing.out(Easing.cubic) }));
          scheduleNext(280 + waits[0]);
        });
      } else {
        scheduleNext(waits[0]);
      }
    } else {
      blink.set(1);
    }
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
      cancelAnimation(blink);
    };
  }, [live, plan.blink, seed, wake, blink]);

  // Gaze, signature face cycles, and the aura pulse have a purpose while the
  // Bot is thinking. Ordinary idle rows schedule none of those worklets.
  useEffect(() => {
    if (!plan.gaze && !plan.cycle && !plan.pulse) {
      for (const value of [gazeX, gazeY, cycle, pulse]) cancelAnimation(value);
      gazeX.set(0);
      gazeY.set(0);
      cycle.set(0);
      pulse.set(0);
      return;
    }
    const rand = seeded(`${seed}:thinking`);
    const span = (lo: number, hi: number) => lo + (hi - lo) * rand();
    const glance = (axis: number) =>
      withRepeat(
        withSequence(
          withDelay(span(1800, 3600), withTiming(span(-1, 1) * axis, { duration: 380, easing: Easing.inOut(Easing.cubic) })),
          withDelay(span(900, 2200), withTiming(span(-1, 1) * axis, { duration: 420, easing: Easing.inOut(Easing.cubic) })),
          withDelay(span(1200, 2600), withTiming(0, { duration: 460, easing: Easing.inOut(Easing.cubic) })),
        ),
        -1,
      );
    if (plan.gaze) {
      gazeX.set(glance(1));
      gazeY.set(glance(0.6));
    } else {
      gazeX.set(0);
      gazeY.set(0);
    }
    if (plan.cycle) cycle.set(withRepeat(withTiming(1, { duration: 2000, easing: Easing.linear }), -1));
    else cycle.set(0);
    if (plan.pulse) pulse.set(withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.sin) }), -1, true));
    else pulse.set(0);
    return () => {
      for (const value of [gazeX, gazeY, cycle, pulse]) cancelAnimation(value);
    };
  }, [plan.gaze, plan.cycle, plan.pulse, seed, gazeX, gazeY, cycle, pulse]);

  useEffect(() => {
    const target = mood === 'thinking' ? 1 : 0;
    if (!live) {
      think.set(target);
      return;
    }
    if (think.get() === target) return;
    think.set(withTiming(target, { duration: 420, easing: Easing.inOut(Easing.cubic) }));
  }, [mood, live, think]);

  useEffect(() => {
    if (reaction === 0 || !live) {
      cancelAnimation(joy);
      joy.set(0);
      return;
    }
    joy.set(
      withSequence(
        withTiming(1, { duration: 160, easing: Easing.out(Easing.cubic) }),
        withDelay(720, withTiming(0, { duration: 360, easing: Easing.inOut(Easing.cubic) })),
      ),
    );
    return () => cancelAnimation(joy);
  }, [reaction, live, joy]);

  return { blink, gazeX, gazeY, think, joy, cycle, pulse };
}
