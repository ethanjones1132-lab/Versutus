/** Sizes and rules of the bottom tab bar (`components/nav/tab-bar.tsx`). */

export const TABS = ['chat', 'bots', 'activity', 'tools'] as const;
export type TabName = (typeof TABS)[number];

export const TAB_HREF = {
  chat: '/chat',
  bots: '/bots',
  activity: '/activity',
  tools: '/terminal',
} as const satisfies Record<TabName, string>;

/** Above the phone's own bottom inset. */
export const TAB_BAR_HEIGHT = 70;

/**
 * The light behind the tab you are in: centred on its icon and name, and gone
 * before the bar's foot, so none of it falls on the phone's own buttons below.
 */
export const TAB_LIGHT = { centre: 32, reach: 38 } as const;

/** Under this, a phone on its side has no room for a bar and a page. */
const SHORTEST_WINDOW = 500;

export function tabBarVisible(input: { keyboardOpen: boolean; windowHeight: number }): boolean {
  return !input.keyboardOpen && input.windowHeight >= SHORTEST_WINDOW;
}

/** What the dot on Activity says aloud; nothing when nobody is waiting. */
export function activityBadge(input: { questions: number; approvals: number }): string | undefined {
  const waiting = input.questions + input.approvals;
  return waiting > 0 ? `${waiting} waiting on you` : undefined;
}
