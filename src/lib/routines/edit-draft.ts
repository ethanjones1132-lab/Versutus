import type { WhenChoice } from '@/lib/routines/when';

/** One step while a routine is being built. The id lasts for this edit only. */
export type DraftStep = {
  id: string;
  prompt: string;
  botId: string;
  botName: string;
  backendId?: string;
};

/** What the edit screen keeps across Back, rotation and a failed save. */
export type HeldDraft = {
  key: string;
  name: string;
  dirty: boolean;
  steps?: DraftStep[];
  when?: WhenChoice;
  notify?: boolean;
};

let held: HeldDraft | null = null;
let stepSerial = 0;

/** A new step id. Unique for this app session, not stored as identity. */
export function newStepId(): string {
  stepSerial += 1;
  return `step-${stepSerial}`;
}

/**
 * Move the step at `from` to `to`.
 * An index outside the list, or a move onto itself, leaves the list as it is.
 */
export function moveStep<T>(steps: readonly T[], from: number, to: number): T[] {
  if (from === to) return steps.slice();
  if (from < 0 || to < 0 || from >= steps.length || to >= steps.length) return steps.slice();
  const next = steps.slice();
  const [item] = next.splice(from, 1);
  if (item === undefined) return steps.slice();
  next.splice(to, 0, item);
  return next;
}

export function holdDraft(draft: HeldDraft): void {
  held = draft;
}

/** The draft for this key, or null. Reading it does not drop it. */
export function takeDraft(key: string): HeldDraft | null {
  if (!held || held.key !== key) return null;
  return held;
}

export function clearDraft(key: string): void {
  if (held?.key === key) held = null;
}
