import { DrawerMenuButton } from '@/components/nav/drawer-menu-button';
import { TabBar } from '@/components/nav/tab-bar';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AgenticRunSheet } from '@/components/activity/agentic-run-sheet';
import { ActivityPage } from '@/components/activity/activity-page';
import { AppHeader, ErrorCard, Screen } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useActivityDay } from '@/hooks/use-activity-day';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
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
  const { status, activeGateway, selectSession, requestSurface, refreshPendingApprovals, loadRunEvents, requestedRunFocus, clearRequestedRunFocus } = useGateway();
  const focused = useIsFocused();
  const day = useActivityDay(focused);
  const stageHold = useStageHold(focused);

  const [refreshing, setRefreshing] = useState(false);
  // A refused refresh read is named below the header instead of ending the
  // spinner as if the pull succeeded; cleared by the next success.
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const ambient = useAmbientParallaxScroll();
  const { onScroll } = ambient;
  const insets = useSafeAreaInsets();
  // A run here is one agent's work, not a routine's result, so it opens as
  // what that agent did. A notice about one asks for it the same way.
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const gatewayId = activeGateway?.id;
  const [runGate, setRunGate] = useState(gatewayId);
  if (runGate !== gatewayId) {
    setRunGate(gatewayId);
    setOpenRunId(null);
  }
  useEffect(() => {
    if (!requestedRunFocus) return undefined;
    const timer = setTimeout(() => {
      setOpenRunId(requestedRunFocus.runId);
      clearRequestedRunFocus();
    }, 0);
    return () => clearTimeout(timer);
  }, [clearRequestedRunFocus, requestedRunFocus]);
  const openRoutines = (mode?: 'setup' | 'list') => {
    router.push(mode === 'setup' ? '/routines/edit' : '/routines');
  };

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
    void day.refresh();
    // Hold the spinner briefly so recovery isn't a disorienting flash.
    const elapsed = Date.now() - started;
    if (elapsed < 400) await new Promise((resolve) => setTimeout(resolve, 400 - elapsed));
    setRefreshing(false);
  };

  const scroll = useRef<ScrollView>(null);
  const scrollTo = useCallback((y: number) => scroll.current?.scrollTo({ y, animated: false }), []);
  const stageFollows = useCallback(
    (y: number) => onScroll({ nativeEvent: { contentOffset: { x: 0, y } } } as Parameters<typeof onScroll>[0]),
    [onScroll],
  );
  const clamp = useScrollClamp({ scrollTo, onMoved: stageFollows });
  // Another Gate's day starts at the top.
  const { toTop } = clamp;
  const gateId = activeGateway?.id;
  const shownGate = useRef(gateId);
  useEffect(() => {
    if (shownGate.current === gateId) return;
    shownGate.current = gateId;
    toTop();
  }, [gateId, toTop]);
  const { refreshRoutines } = day;
  // Reselecting the tab scrolls to the top and reads the day's routines again.
  const reselect = useCallback(() => {
    toTop();
    void refreshRoutines();
  }, [refreshRoutines, toTop]);

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} parallaxY={ambient.parallaxY}>
      <AppHeader variant="page" title="Activity" inset={Spacing.four - 4} leading={<DrawerMenuButton />} />
      <ScrollView
        {...SCROLL_FADE}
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
        onScrollBeginDrag={stageHold.onScrollBeginDrag}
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

        <BotFigureAnimationProvider active={focused}>
          <ActivityPage
            day={day}
            focused={focused}
            onOpenRun={setOpenRunId}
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
      </ScrollView>
      <TabBar active="activity" onReselect={reselect} />
      <AgenticRunSheet
        key={openRunId ?? 'none'}
        runId={openRunId}
        loadEvents={loadRunEvents}
        onClose={() => setOpenRunId(null)}
      />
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
});
