/** When the opening's light moves. Every function runs on the UI thread too. */

function smooth(value: number): number {
  'worklet';
  const x = Math.min(1, Math.max(0, value));
  return x * x * (3 - 2 * x);
}

/** First light is over by now. */
export const FIRST_LIGHT_MS = 2300;

/**
 * The first moments of an app start: the eyes open in the dark, the lamp
 * comes up, then the words. `null` means it has already happened.
 */
export function firstLight(elapsedMs: number | null): { eyes: number; lamp: number; words: number } {
  'worklet';
  if (elapsedMs === null) return { eyes: 1, lamp: 1, words: 1 };
  return {
    eyes: smooth((elapsedMs - 250) / 380),
    lamp: smooth((elapsedMs - 760) / 1500),
    words: smooth((elapsedMs - 1310) / 800),
  };
}

/** One Bot handing the light to the next. */
export const HANDOVER_MS = 720;

/**
 * `outgoing` and `incoming` are how much of each Bot is there; `wake` is how
 * far the light inside the new one has come up. The words change in the dark
 * between them.
 */
export function handover(progress: number): {
  outgoing: number;
  incoming: number;
  wake: number;
  title: 'old' | 'new';
} {
  'worklet';
  return {
    outgoing: 1 - smooth(progress * 2.1),
    incoming: progress >= 1 ? 1 : smooth(progress * 2 - 0.85),
    wake: progress >= 1 ? 1 : smooth(progress * 1.9 - 0.9),
    title: progress < 0.5 ? 'old' : 'new',
  };
}
