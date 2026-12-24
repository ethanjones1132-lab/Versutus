import { Drawer, type DrawerContentComponentProps } from 'expo-router/drawer';
import type { ReactNode } from 'react';
import { Platform, useWindowDimensions, View } from 'react-native';

import { DrawerPage, drawerFrameStyle, drawerWidthFor } from '@/components/nav/drawer-page';
import { SideDrawerContent } from '@/components/nav/side-drawer-content';
import { BotRosterProvider } from '@/context/bot-roster-provider';

/**
 * The drawer's content renderer, built once at module level: a fresh function
 * identity on every render of this layout is one more reason the navigator
 * rebuilds a drawer that is usually closed.
 */
const renderDrawerContent = (props: DrawerContentComponentProps) => <SideDrawerContent {...props} />;

/** Every tab's page is the card that slides aside; built once, like the drawer's content. */
const pageLayout = ({ children, route }: { children: ReactNode; route: { name: string } }) => (
  <DrawerPage chat={route.name === 'chat'}>{children}</DrawerPage>
);

/**
 * Navigation per docs/visual-direction-2026-09.md + CHARTER: four bottom tabs
 * (Chat, Bots, Activity, Tools), drawn by our own TabBar inside each screen,
 * and the side drawer behind them. The drawer stays the navigator, so the page,
 * bar and all, slides aside to show it. `/home` is retained only as a legacy redirect to Chat.
 *
 * The `(tabs)` group name is historical — Expo Router group folders do not
 * affect URLs, so `/chat`, `/activity`, and `/terminal` keep working.
 */
export default function TabsLayout() {
  const { width } = useWindowDimensions();
  return (
    <BotRosterProvider>
      <View style={drawerFrameStyle(Platform.OS)}>
        <Drawer
          initialRouteName="chat"
          drawerContent={renderDrawerContent}
          screenLayout={pageLayout}
          screenOptions={{
            headerShown: false,
            // Clear, so the drawer's light runs on around the slid page.
            sceneStyle: { backgroundColor: 'transparent' },
            drawerType: 'back',
            swipeEnabled: true,
            swipeEdgeWidth: 44,
            // No scrim and no panel: the page itself says where the drawer ends, and a
            // tap on what still shows of it closes the drawer.
            overlayColor: 'transparent',
            drawerStyle: {
              backgroundColor: 'transparent',
              width: drawerWidthFor(width),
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
      </View>
    </BotRosterProvider>
  );
}
