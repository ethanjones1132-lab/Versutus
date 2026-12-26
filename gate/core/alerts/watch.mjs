export const CHECK_MS = 60_000;
export const STOPPED_AFTER_MS = 300_000;
export const GAP_MS = 180_000;

export function newHermes() {
  return {
    lastCheckAt: null, lastUpAt: null, upSince: null, downFrom: null,
    stopped: false, backAt: null, wasDownFrom: null, tries: [], wontStart: false,
  };
}

export function stepHermes(state, { answering, now }) {
  const gap = state.lastCheckAt === null || now - state.lastCheckAt > GAP_MS || now < state.lastCheckAt;
  const next = { ...state, lastCheckAt: now };
  if (answering) {
    if (state.stopped) {
      next.backAt = now;
      next.wasDownFrom = state.lastUpAt;
    }
    next.lastUpAt = now;
    next.upSince = gap ? now : state.upSince ?? now;
    next.downFrom = null;
    next.stopped = false;
    next.wontStart = false;
  } else {
    next.upSince = null;
    next.downFrom = gap ? now : state.downFrom ?? now;
    if (!state.stopped && state.lastUpAt !== null && now - next.downFrom >= STOPPED_AFTER_MS) {
      next.stopped = true;
      next.backAt = null;
      next.wasDownFrom = null;
    }
  }
  return next;
}

const TRY_AFTER_MS = 120_000;
const TRY_INTERVAL_MS = 300_000;
const TRY_WINDOW_MS = 3_600_000;

export function recentTries(state, now) {
  return state.tries.filter((at) => now - at < TRY_WINDOW_MS);
}

export function shouldTry(state, now) {
  const tries = recentTries(state, now);
  return state.downFrom !== null && now - state.downFrom >= TRY_AFTER_MS
    && !state.wontStart && tries.length < 3
    && (tries.length === 0 || now - tries.at(-1) >= TRY_INTERVAL_MS);
}
