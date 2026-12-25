import type { LiveLiquid } from './live-types';

let live: LiveLiquid | null | undefined;

/**
 * The drawn liquid, or null where its shaders will not start. The drawer and
 * the pages must open either way, so the plain versions stand in.
 */
export function liveLiquid(): LiveLiquid | null {
  if (live !== undefined) return live;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a plain import would throw before anything could catch it
    const kit = require('./liquid-live') as LiveLiquid & { liquidReady: () => boolean };
    live = kit.liquidReady() ? kit : null;
  } catch {
    live = null;
  }
  return live;
}
