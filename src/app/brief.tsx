import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet } from 'react-native';

import { BriefView, type BriefOpen } from '@/components/brief/brief-view';
import { Wash } from '@/components/material/wash';
import { BACK, HeaderIcon } from '@/components/nav/header-icon';
import { resultRoute } from '@/components/routines/result-line';
import { AppHeader, Screen, Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import type { Brief } from '@/lib/brief/brief';
import { hourTone } from '@/lib/material/day-hours';
import { SCROLL_FADE } from '@/lib/motion/scroll-fade';
import { screenEdgesFor } from '@/lib/motion/screen-edges';
import { deviceHour12 } from '@/lib/routines/day-words';

const INSET = 24;

function why(error: unknown): string {
  if ((error as { status?: number } | null)?.status === 404) return 'The Gate on this PC is too old for the morning brief.';
  return error instanceof Error ? error.message : String(error);
}

type Read = { pc: string; brief?: Brief; error?: string };

/** What ran overnight, what waits for you and what is due today, on this PC. */
export default function BriefPage() {
  const router = useRouter();
  const { status, activeGateway, pcAlerts } = useGateway();
  const pc = status === 'connected' ? activeGateway?.id : undefined;
  const [read, setRead] = useState<Read>();
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!pc || !pcAlerts?.readBrief) return;
    try {
      const brief = await pcAlerts.readBrief(Intl.DateTimeFormat().resolvedOptions().timeZone);
      setRead({ pc, brief });
    } catch (error) {
      setRead({ pc, error: why(error) });
    }
  }, [pc, pcAlerts]);

  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const open = useCallback((target: BriefOpen) => {
    if (target.to === 'activity') router.navigate('/activity');
    else if (target.to === 'results') router.push('/routines/results');
    else if (target.to === 'routine') router.push({ pathname: '/routines/[id]', params: { id: target.routine } });
    else {
      const route = resultRoute(target.row);
      if (route) router.push(route);
    }
  }, [router]);

  const back = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/activity');
  }, [router]);

  // Another PC's brief is never shown under this one's name.
  const shown = read && read.pc === pc ? read : undefined;
  const line = !pc ? 'Not connected to this PC.' : shown?.error ?? (shown?.brief ? null : 'Reading the brief');

  return (
    <Screen edges={screenEdgesFor({ platform: Platform.OS, hasDock: true })} ambient={false}>
      <Wash ink={hourTone(new Date(shown?.brief?.at ?? 0).getHours())} />
      <AppHeader variant="page" title="Brief" inset={INSET} leading={<HeaderIcon name={BACK} label="Back" onPress={back} />} />
      <ScrollView
        {...SCROLL_FADE}
        style={styles.body}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}>
        {line ? <Text color="secondary" style={styles.line}>{line}</Text> : null}
        {shown?.brief ? <BriefView brief={shown.brief} hour12={deviceHour12()} onOpen={open} /> : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1 },
  content: { paddingHorizontal: INSET, paddingBottom: 40 },
  line: { fontSize: 15, lineHeight: 21, marginTop: 24 },
});
