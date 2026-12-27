import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback, useMemo, useRef } from 'react';
import { NativeScrollEvent, NativeSyntheticEvent, Platform, ScrollView, StyleSheet, View } from 'react-native';

import { Wash } from '@/components/material/wash';
import { BACK, HeaderIcon } from '@/components/nav/header-icon';
import { AskHeadlinesCard } from '@/components/routines/ask-headlines';
import { DayLine } from '@/components/routines/day-line';
import { ResultRow } from '@/components/routines/result-row';
import { resultRoute } from '@/components/routines/result-line';
import { AppHeader, Screen, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useNow } from '@/hooks/use-now';
import { hourTone } from '@/lib/material/day-hours';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { deviceHour12, resultSubtitle, resultWhen } from '@/lib/routines/day-words';
import { newestFirst, startedMs } from '@/lib/routines/result-copy';
import { RESULTS_UNREADABLE, resultDays, type ResultRow as EveryRow } from '@/lib/routines/results';
import { useRoutines } from '@/context/routines-provider';

const INSET = 24;
const LOAD_MARGIN = 240;

/** Every result this PC has kept, by day, on one liquid line per day. */
export default function ResultsPage() {
  const router = useRouter();
  const focused = useIsFocused();
  const { state, error, everyResult, resultsRead, results, unreadable, moreResults, refresh } = useRoutines();
  const now = useNow(60_000, focused, focused);
  const hour12 = deviceHour12();
  const viewportHeight = useRef(0);

  useFocusEffect(useCallback(() => {
    void refresh();
  }, [refresh]));

  const days = useMemo(() => (everyResult ? resultDays(everyResult, now) : []), [everyResult, now]);
  const openRow = useCallback((row: EveryRow) => {
    const target = resultRoute(row);
    if (target) router.push(target);
  }, [router]);
  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/routines');
  }, [router]);
  const loadMore = useCallback(() => {
    if (focused && everyResult?.length) void moreResults();
  }, [everyResult, focused, moreResults]);
  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = event.nativeEvent;
    if (contentOffset.y + layoutMeasurement.height >= contentSize.height - LOAD_MARGIN) loadMore();
  }, [loadMore]);
  const onContentSizeChange = useCallback((_width: number, height: number) => {
    if (viewportHeight.current > 0 && height <= viewportHeight.current + LOAD_MARGIN) loadMore();
  }, [loadMore]);

  const legacy = everyResult == null;
  const legacyResults = newestFirst(results);
  const empty = resultsRead === 'ready'
    ? unreadable > 0 ? null : 'No results yet.'
    : state === 'offline' ? (error ?? 'Not connected to this PC.')
      : resultsRead === 'failed' ? RESULTS_UNREADABLE : 'Loading results';

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} ambient={false}>
      <Wash ink={hourTone(new Date(now).getHours())} />
      <AppHeader
        variant="page"
        title="Results"
        inset={INSET}
        leading={<HeaderIcon name={BACK} label="Back" onPress={back} />}
      />
      <View style={styles.body}>
        <ScrollView
          {...SCROLL_FADE}
          onScroll={onScroll}
          scrollEventThrottle={16}
          onLayout={(event) => { viewportHeight.current = event.nativeEvent.layout.height; }}
          onContentSizeChange={onContentSizeChange}
          contentContainerStyle={styles.content}>
          <View style={styles.list}>
            {!legacy ? <AskHeadlinesCard active={focused} /> : null}
            {days.map((day, index) => (
              <View key={day.key} style={styles.day}>
                <Text style={styles.dayTitle}>{day.title}</Text>
                <Text color="secondary" style={styles.dayLine}>{day.line}</Text>
                <DayLine rows={day.rows} onOpen={openRow} active={focused && index === 0} now={now} />
              </View>
            ))}
            {!legacy && days.length === 0 && empty ? (
              <Text color="secondary" style={styles.empty}>{empty}</Text>
            ) : null}
            {legacy ? (
              legacyResults.length > 0 ? (
                <>
                  <Text style={styles.dayTitle}>Results</Text>
                  {legacyResults.map((run, index) => {
                    const copy = resultSubtitle(run);
                    const at = startedMs(run);
                    const botId = run.steps.find((step) => step.botId)?.botId ?? run.id;
                    return (
                      <ResultRow
                        key={run.id}
                        runId={run.id}
                        name={run.name}
                        line={copy.text}
                        tone={copy.tone}
                        when={at ? resultWhen(at, now, hour12) : ''}
                        botId={botId}
                        first={index === 0}
                        onOpen={(id) => { router.push({ pathname: '/routines/run/[runId]', params: { runId: id } }); }}
                      />
                    );
                  })}
                </>
              ) : (
                <Text color="secondary" style={styles.empty}>No results yet.</Text>
              )
            ) : null}
            {unreadable > 0 ? (
              <Text color="secondary" style={styles.note}>
                {unreadable === 1
                  ? '1 result on this PC could not be read.'
                  : `${unreadable} results on this PC could not be read.`}
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: {
    flex: 1,
  },
  content: {
    paddingBottom: 40,
  },
  list: {
    paddingHorizontal: 20,
  },
  day: {
    marginBottom: 26,
  },
  dayTitle: {
    fontFamily: FontFamily.serif,
    fontSize: 27,
    lineHeight: 32,
    marginLeft: 4,
    marginBottom: 4,
  },
  dayLine: {
    fontSize: 15,
    lineHeight: 20,
    marginLeft: 4,
  },
  empty: {
    fontSize: 15,
    lineHeight: 20,
    marginLeft: 4,
    marginTop: 24,
  },
  note: {
    fontSize: 14.5,
    lineHeight: 20,
    marginTop: 14,
  },
});
