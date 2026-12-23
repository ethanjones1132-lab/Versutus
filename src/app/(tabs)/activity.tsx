import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { TabBar } from '@/components/nav/tab-bar';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActivityPage } from '@/components/activity/activity-page';
import { RoutinesSection } from '@/components/activity/routines-section';
import { AppHeader, ErrorCard, Icon, PressableScale, Screen } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useActivityDay } from '@/hooks/use-activity-day';
import { useHeaderScrolled } from '@/hooks/use-header-scrolled';
import { useScrollClamp } from '@/hooks/use-scroll-clamp';
import { useTokens } from '@/hooks/use-tokens';
import { useStageHold } from '@/lib/stage/use-stage-hold';
import { BotFigureAnimationProvider } from '@/lib/avatar/figure-motion-context';
import { humanizeGatewayError } from '@/lib/gateway/error-humanizer';
import { useAmbientParallaxScroll } from '@/lib/motion/ambient-parallax';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { tabContentPaddingBottom } from '@/lib/motion/tab-insets';
/** Activity: what waits, the day, and what comes next. */
export default function ActivityScreen() {
  const router = useRouter();
  const tokens = useTokens();
  const { status, activeGateway, requestRunFocus, selectSession, requestSurface, refreshPendingApprovals } =
    useGateway();
  const focused = useIsFocused();
  const day = useActivityDay(focused);
  const stageHold = useStageHold(focused);

  const [refreshing, setRefreshing] = useState(false);
  // A refused refresh read is named below the header instead of ending the
  // spinner as if the pull succeeded; cleared by the next success.
  const [refreshError, setRefreshError] = useState<string | null>(null);
  // All routines reads its own list, so a pull has to tell it.
  const [routinesReloadSignal, setRoutinesReloadSignal] = useState(0);
  const [allRoutines, setAllRoutines] = useState(false);
  const ambient = useAmbientParallaxScroll();
  const { scrolled, onScroll } = useHeaderScrolled(ambient.onScroll);
  const insets = useSafeAreaInsets();
  // Any run on Activity opens Runs *on that run*: the same door a run
  // notice uses, so Runs finds it, scrolls to it and lights its edge.
  const openRun = useCallback(
    (runId: string) => {
      requestRunFocus({ runId });
      router.push('/runs');
    },
    [requestRunFocus, router],
  );

  const onRefresh = async () => {
    setRefreshing(true);
    const started = Date.now();
    try {
      // Refresh the approvals inbox first; the other reads join any already in flight.
      await refreshPendingApprovals();
      setRefreshError(null);
    } catch (caught) {
      setRefreshError(caught instanceof Error ? caught.message : String(caught));
    }
    setRoutinesReloadSignal((n) => n + 1);
    void day.refresh();
    // Hold the spinner briefly so recovery isn't a disorienting flash.
    const elapsed = Date.now() - started;
    if (elapsed < 400) await new Promise((resolve) => setTimeout(resolve, 400 - elapsed));
    setRefreshing(false);
  };

  // Where the page was left for All routines, to go back to.
  const scroll = useRef<ScrollView>(null);
  const leftAt = useRef(0);
  const restoreTo = useRef<number | null>(null);
  const scrollTo = useCallback((y: number) => scroll.current?.scrollTo({ y, animated: false }), []);
  const headerFollows = useCallback(
    (y: number) => onScroll({ nativeEvent: { contentOffset: { x: 0, y } } } as Parameters<typeof onScroll>[0]),
    [onScroll],
  );
  const restoring = useCallback(() => (allRoutines ? null : restoreTo.current), [allRoutines]);
  const clamp = useScrollClamp({ scrollTo, onMoved: headerFollows, wanted: restoring });
  // Another Gate's day starts at the top; a place saved in the last one means nothing there.
  const { toTop } = clamp;
  const gateId = activeGateway?.id;
  const shownGate = useRef(gateId);
  useEffect(() => {
    if (shownGate.current === gateId) return;
    shownGate.current = gateId;
    leftAt.current = 0;
    restoreTo.current = null;
    toTop();
  }, [gateId, toTop]);
  const openRoutines = () => {
    leftAt.current = clamp.offset();
    restoreTo.current = null;
    scroll.current?.scrollTo({ y: 0, animated: false });
    setAllRoutines(true);
  };

  const { refreshRoutines } = day;
  const leaveRoutines = useCallback(() => {
    if (allRoutines) restoreTo.current = leftAt.current;
    setAllRoutines(false);
    void refreshRoutines();
  }, [allRoutines, refreshRoutines]);
  // Android's Back leaves All routines before it leaves the tab.
  useEffect(() => {
    if (!allRoutines || !focused) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leaveRoutines();
      return true;
    });
    return () => subscription.remove();
  }, [allRoutines, focused, leaveRoutines]);

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} parallaxY={ambient.parallaxY}>
      <AppHeader
        variant="page"
        title={allRoutines ? 'Routines' : 'Activity'}
        inset={Spacing.four - 4}
        leading={
          allRoutines ? (
            <PressableScale
              onPress={leaveRoutines}
              accessibilityRole="button"
              accessibilityLabel="Back to Activity"
              hitSlop={6}
              style={styles.back}>
              <Icon name={{ ios: 'chevron.left', android: 'arrow_back', web: 'arrow_back' }} size={22} />
            </PressableScale>
          ) : (
            <DrawerMenuButton />
          )
        }
        scrolled={scrolled}
      />
      <ScrollView
        ref={scroll}
        style={styles.list}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: tabContentPaddingBottom({ platform: Platform.OS, insetBottom: insets.bottom }) },
        ]}
        onScroll={(event) => {
          clamp.onScroll(event);
          onScroll(event);
          stageHold.onScroll();
        }}
        onScrollEndDrag={stageHold.onScrollEndDrag}
        onMomentumScrollBegin={stageHold.onMomentumScrollBegin}
        onMomentumScrollEnd={stageHold.onMomentumScrollEnd}
        // The page is laid out again in stages, so a restore is retried as it grows.
        onLayout={clamp.onLayout}
        onContentSizeChange={clamp.onContentSizeChange}
        onScrollBeginDrag={() => {
          restoreTo.current = null;
          stageHold.onScrollBeginDrag();
        }}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void onRefresh()}
            tintColor={tokens.accent}
            colors={[tokens.accent]}
            progressBackgroundColor={tokens.backgroundElevated}
          />

        }>
          {status === 'connected' && refreshError ? (
            <ErrorCard
              cause={humanizeGatewayError(refreshError).cause}
              affected="Activity's approvals inbox"
              next="Retry the refresh."
              onRetry={() => void onRefresh()}
              onDismiss={() => setRefreshError(null)}
            />
          ) : null}

          {allRoutines ? (
            <RoutinesSection reloadSignal={routinesReloadSignal} />
          ) : (
            <BotFigureAnimationProvider active={focused}>
              <ActivityPage
                day={day}
                focused={focused}
                onOpenRun={openRun}
                onOpenSession={({ sessionId, backendId, botId }) => {
                  // The same door the session sheet uses: validate, switch the
                  // thread, then show it. The row's own backend and Bot travel
                  // with the tap so it opens that exact scope, never the
                  // conversation that happened to be selected.
                  requestSurface(botId ? { kind: 'bot', botId } : { kind: 'configurable' });
                  let opened: unknown;
                  opened = selectSession(sessionId, { backendId, botId });
                  router.push('/chat');
                  // One that would not open leaves the opening, not another Bot's thread.
                  void (opened as Promise<boolean | undefined> | undefined)?.then((ok) => {
                    if (!ok) requestSurface({ kind: 'opening' });
                  });
                }}
                onAllRoutines={openRoutines}
                onAddGateway={() => router.push('/gateway/add')}
              />
            </BotFigureAnimationProvider>
          )}
      </ScrollView>
      <TabBar active="activity" onReselect={leaveRoutines} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: Spacing.four - 4,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.four,
    gap: Spacing.four,
    flexGrow: 1,
  },
  // The drawer button's box, so the title does not move; hitSlop makes it 44.
  back: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
