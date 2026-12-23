import { Drawer, type DrawerContentComponentProps } from 'expo-router/drawer';

import { SideDrawerContent } from '@/components/nav/side-drawer-content';
import { Palette } from '@/constants/tokens';
import { BotRosterProvider } from '@/context/bot-roster-provider';

/**
 * The drawer's content renderer, built once at module level: a fresh function
 * identity on every render of this layout is one more reason the navigator
 * rebuilds a drawer that is usually closed.
 */
const renderDrawerContent = (props: DrawerContentComponentProps) => <SideDrawerContent {...props} />;

/**
 * Navigation per docs/visual-direction-2026-09.md + CHARTER: four bottom tabs
 * (Chat, Bots, Activity, Tools), drawn by our own TabBar inside each screen,
 * and the side drawer over them. The drawer stays the navigator, so it slides
 * over the bar. `/home` is retained only as a legacy redirect to Chat.
 *
 * The `(tabs)` group name is historical — Expo Router group folders do not
 * affect URLs, so `/chat`, `/activity`, and `/terminal` keep working.
 */
export default function TabsLayout() {
  return (
    <BotRosterProvider>
      <Drawer
        initialRouteName="chat"
        drawerContent={renderDrawerContent}
        screenOptions={{
          headerShown: false,
          drawerType: 'front',
          swipeEnabled: true,
          swipeEdgeWidth: 44,
          overlayColor: 'rgba(0, 0, 0, 0.55)',
          drawerStyle: {
            backgroundColor: Palette.backgroundElevated,
            width: 300,
          },
        }}>
        <Drawer.Screen
          name="chat"
          options={{
            title: 'Chats',
            drawerLabel: 'Chats',
          }}
        />
        <Drawer.Screen
          name="bots"
          options={{
            title: 'Bots',
            drawerLabel: 'Bots',
          }}
        />
        <Drawer.Screen
          name="activity"
          options={{
            title: 'Activity',
            drawerLabel: 'Activity',
          }}
        />
        <Drawer.Screen
          name="terminal"
          options={{
            title: 'Tools',
            drawerLabel: 'Tools',
          }}
        />
        <Drawer.Screen
          name="home"
          options={{
            drawerItemStyle: { display: 'none' },
          }}
        />
        <Drawer.Screen
          name="index"
          options={{
            drawerItemStyle: { display: 'none' },
          }}
        />
      </Drawer>
    </BotRosterProvider>
  );
}
