// Self-check fixture helper for the worklet scan in scripts/verify-config.mts.
// It is a worklet, so a worklet that calls it is allowed to call it.
export function shiftOpacity(value: number): number {
  'worklet';
  return value > 0 ? 1 : 0;
}
