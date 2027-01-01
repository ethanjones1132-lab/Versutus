// ─── The demo, in a store build ───────────────────────────────────
// "Try the demo" mounts the showcase fleet (sample Bots, chats, approvals and
// routines) in place of a live Gate, so a Play reviewer or a tester with no PC
// can see every page. It lasts until Exit demo or the app is closed, and it
// sends nothing anywhere: the showcase provider answers every call itself.

import { useSyncExternalStore } from 'react';

let on = false;
const listeners = new Set<() => void>();

function tell() {
  for (const listener of listeners) listener();
}

export function subscribeDemo(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function demoOn(): boolean {
  return on;
}

export function startDemo(): void {
  if (on) return;
  on = true;
  tell();
}

export function exitDemo(): void {
  if (!on) return;
  on = false;
  tell();
}

/** Whether the demo is showing; the root swaps its gateway provider on it. */
export function useDemoMode(): boolean {
  return useSyncExternalStore(subscribeDemo, demoOn, demoOn);
}
