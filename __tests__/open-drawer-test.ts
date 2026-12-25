import { openDrawer, type DrawerReach } from '@/lib/nav/open-drawer';

const DRAWER = { name: '(tabs)', state: { key: 'drawer-1' } };

function reach(state: ReturnType<NonNullable<DrawerReach['getState']>>, parent?: DrawerReach) {
  const dispatch = jest.fn();
  return { dispatch, getState: () => state, getParent: () => parent };
}

test('a page pushed over the tabs opens the drawer underneath and slides off it', () => {
  const root = reach({ key: 'root', index: 1, routes: [DRAWER, { name: 'routines/index' }] });
  openDrawer(root);
  expect(root.dispatch.mock.calls).toEqual([
    [{ type: 'OPEN_DRAWER', target: 'drawer-1' }],
    [{ type: 'POP', target: 'root', payload: { count: 1 } }],
  ]);
});

test('a page inside a stack of its own reaches past it', () => {
  const root = reach({ key: 'root', index: 2, routes: [DRAWER, { name: 'chats' }, { name: 'usage' }] });
  const usage = reach({ key: 'usage', index: 0, routes: [{ name: 'index' }] }, root);
  openDrawer(usage);
  expect(usage.dispatch).not.toHaveBeenCalled();
  expect(root.dispatch).toHaveBeenLastCalledWith({ type: 'POP', target: 'root', payload: { count: 2 } });
});

test('a tab opens its own drawer and nothing is popped', () => {
  const root = reach({ key: 'root', index: 0, routes: [DRAWER] });
  openDrawer(reach({ key: 'drawer-1', index: 2, routes: [{ name: 'chat' }] }, root));
  expect(root.dispatch.mock.calls).toEqual([[{ type: 'OPEN_DRAWER', target: 'drawer-1' }]]);
});

test('with no tabs in sight the plain action is sent', () => {
  const dispatch = jest.fn();
  openDrawer({ dispatch });
  expect(dispatch).toHaveBeenCalledWith({ type: 'OPEN_DRAWER' });
});
