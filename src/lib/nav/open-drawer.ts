type Route = { name: string; state?: { key?: string } };
type State = { key?: string; index?: number; routes?: readonly Route[] };

/** The little of a navigator this needs. */
export type DrawerReach = {
  dispatch: (action: { type: string; target?: string; payload?: object }) => void;
  getState?: () => State | undefined;
  getParent?: () => DrawerReach | undefined;
};

/**
 * Opens the side drawer from any page. The drawer holds the tabs, so a page
 * pushed over them (Routines, Usage) has none of its own to open: the one
 * underneath is opened, and the page slides off it.
 */
export function openDrawer(navigation: DrawerReach): void {
  for (let at: DrawerReach | undefined = navigation; at; at = at.getParent?.()) {
    const state: State | undefined = at.getState?.();
    const under = state?.routes?.findIndex((route) => route.name === '(tabs)') ?? -1;
    const drawer = state?.routes?.[under]?.state?.key;
    if (!state || !drawer) continue;
    at.dispatch({ type: 'OPEN_DRAWER', target: drawer });
    const over = (state.index ?? under) - under;
    if (over > 0) at.dispatch({ type: 'POP', target: state.key, payload: { count: over } });
    return;
  }
  navigation.dispatch({ type: 'OPEN_DRAWER' });
}
