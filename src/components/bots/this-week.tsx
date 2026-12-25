import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { SwitchRow, Text } from '@/components/ui';
import { FontFamily, Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import {
  buildScorecards,
  filterRunsByBot,
  medianRunMs,
  SCORECARD_FOOTER_COPY,
  scorecardApprovalCopy,
  scorecardApprovals,
  scorecardCardAnnouncement,
  scorecardCardLine,
  scorecardDurationCopy,
  scorecardFateCopy,
  scorecardRoutineCopy,
  scorecardRoutineHealth,
  scorecardsCarrySpend,
  scorecardSpendCopy,
  scorecardSuccessCopy,
  scorecardSuccessRate,
  scorecardWindowCopy,
  withSpend,
  type ScorecardCardParts,
} from '@/lib/fleet/scorecard';
import type { CronJob } from '@/lib/gateway/cron';
import { SESSION_SPEND_LIST_LIMIT } from '@/lib/gateway/session-analytics';
import { botSpendCapCopy, readBotSpend, type BotSpendRow } from '@/lib/gateway/spend-report';
import { readWeeklyReportOptIn, setWeeklyReportOptIn } from '@/lib/notifications/weekly-report';
import {
  WEEKLY_REPORT_OPT_IN_LABEL,
  WEEKLY_REPORT_OPT_IN_SUMMARY,
  weeklyReportOptInHolds,
  weeklyReportRefusalCopy,
  weeklyReportRefusedBy,
  type WeeklyReportRefusal,
} from '@/lib/notifications/weekly-report-schedule';

const EMPTY = 'No runs on this phone yet.';

type FaceProps = {
  line: string;
  announcement: string;
  empty: boolean;
  windowCopy: string;
  cap: string;
  weekly: boolean;
  refusal: string;
  onWeekly: (next: boolean) => void;
};

function sameFace(prev: FaceProps, next: FaceProps): boolean {
  return (
    prev.line === next.line &&
    prev.announcement === next.announcement &&
    prev.empty === next.empty &&
    prev.windowCopy === next.windowCopy &&
    prev.cap === next.cap &&
    prev.weekly === next.weekly &&
    prev.refusal === next.refusal &&
    prev.onWeekly === next.onWeekly
  );
}

/** One Bot's track record. A parent tick whose words did not change paints nothing new. */
const WeekFace = memo(function WeekFace({
  line,
  announcement,
  empty,
  windowCopy,
  cap,
  weekly,
  refusal,
  onWeekly,
}: FaceProps) {
  return (
    <View style={styles.block}>
      <Text variant="title" style={styles.heading}>
        This week
      </Text>
      <Text variant="caption" color="secondary" style={styles.wrap}>
        {windowCopy}
      </Text>
      {cap ? (
        <Text variant="caption" color="secondary" style={styles.wrap}>
          {cap}
        </Text>
      ) : null}
      {empty ? (
        <Text variant="callout" style={styles.wrap}>
          {EMPTY}
        </Text>
      ) : (
        <View accessible accessibilityLabel={announcement}>
          <Text variant="callout" style={styles.wrap}>
            {line}
          </Text>
        </View>
      )}
      <SwitchRow title={WEEKLY_REPORT_OPT_IN_LABEL} body={WEEKLY_REPORT_OPT_IN_SUMMARY} value={weekly} onValueChange={onWeekly} />
      {refusal ? (
        <Text variant="caption" color="statusDisconnected" style={styles.wrap}>
          {refusal}
        </Text>
      ) : null}
      <Text variant="caption" color="tertiary" style={styles.wrap}>
        {SCORECARD_FOOTER_COPY}
      </Text>
    </View>
  );
}, sameFace);

/**
 * This Bot's scorecard, read only once its sheet is open.
 * "This week" is the runs this phone kept, not a calendar week.
 */
export function ThisWeek({ bot }: { bot: { id: string; displayName: string } }) {
  const { status, cron, readBotSessions, activityRunsForActiveGateway: allRuns } = useGateway();
  const [jobs, setJobs] = useState<CronJob[]>([]);
  const [spend, setSpend] = useState<BotSpendRow | null>(null);
  const [weeklyReport, setWeeklyReport] = useState(false);
  const [weeklyReportRefusal, setWeeklyReportRefusal] = useState<WeeklyReportRefusal | null>(null);
  const attemptTokenRef = useRef(0);
  // A gateway poll rebuilds `cron`. The sheet reads once per open, not on each poll.
  const readers = useRef({ cron, readBotSessions });
  useEffect(() => {
    readers.current = { cron, readBotSessions };
  }, [cron, readBotSessions]);

  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    const { cron: jobsApi, readBotSessions: readSessions } = readers.current;
    const jobsPromise =
      status === 'connected' && jobsApi.available
        ? jobsApi.list().catch(() => [] as CronJob[])
        : Promise.resolve([] as CronJob[]);
    const spendPromise = readSessions
      ? readBotSpend(
          {
            listBots: async () => [{ id: bot.id, displayName: bot.displayName }],
            readBotSessions: readSessions,
          },
          { signal: controller.signal },
        ).catch(() => null)
      : Promise.resolve(null);
    void Promise.all([jobsPromise, spendPromise]).then(([nextJobs, report]) => {
      if (!alive) return;
      setJobs(nextJobs);
      setSpend(report?.rows.find((row) => row.botId === bot.id) ?? null);
    });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [bot.displayName, bot.id, cron.available, status]);

  const refreshWeeklyReport = useCallback(() => {
    let live = true;
    const token = attemptTokenRef.current;
    void readWeeklyReportOptIn().then((state) => {
      if (!live || token !== attemptTokenRef.current) return;
      setWeeklyReport(weeklyReportOptInHolds(state));
      setWeeklyReportRefusal(weeklyReportRefusedBy(state));
    });
    return () => {
      live = false;
    };
  }, []);

  useFocusEffect(refreshWeeklyReport);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') refreshWeeklyReport();
    });
    return () => subscription.remove();
  }, [refreshWeeklyReport]);

  const handleWeeklyReport = useCallback((next: boolean) => {
    attemptTokenRef.current += 1;
    setWeeklyReport(next);
    setWeeklyReportRefusal(null);
    void setWeeklyReportOptIn(next).then((state) => {
      setWeeklyReport(weeklyReportOptInHolds(state));
      setWeeklyReportRefusal(weeklyReportRefusedBy(state));
    });
  }, []);

  const face = useMemo(() => {
    const runs = filterRunsByBot(allRuns, { botId: bot.id });
    const cards = withSpend(buildScorecards(runs), spend ? [spend] : []);
    const card = cards[0];
    const health = scorecardRoutineHealth(jobs).get(bot.id);
    const facts: ScorecardCardParts | null = card
      ? {
          fates: scorecardFateCopy(card.fates),
          success: scorecardSuccessCopy(scorecardSuccessRate(card.fates)),
          timed: scorecardDurationCopy(medianRunMs(runs)),
          approvals: scorecardApprovalCopy(scorecardApprovals(runs)),
          routines: scorecardRoutineCopy(health),
          spend: scorecardSpendCopy(card.spend),
        }
      : null;
    return {
      line: facts ? scorecardCardLine(facts) : '',
      announcement: facts ? scorecardCardAnnouncement(bot.displayName, facts) : EMPTY,
      empty: !facts,
      windowCopy: scorecardWindowCopy(runs.length),
      cap: scorecardsCarrySpend(cards) ? botSpendCapCopy(SESSION_SPEND_LIST_LIMIT) : '',
      refusal: weeklyReportRefusal ? weeklyReportRefusalCopy(weeklyReportRefusal) : '',
    };
  }, [allRuns, bot.displayName, bot.id, jobs, spend, weeklyReportRefusal]);

  return (
    <WeekFace
      line={face.line}
      announcement={face.announcement}
      empty={face.empty}
      windowCopy={face.windowCopy}
      cap={face.cap}
      weekly={weeklyReport}
      refusal={face.refusal}
      onWeekly={handleWeeklyReport}
    />
  );
}

const styles = StyleSheet.create({
  block: { gap: Spacing.two, paddingTop: Spacing.three },
  heading: { fontFamily: FontFamily.serif, fontSize: 22, flexGrow: 1 },
  wrap: { flexGrow: 1 },
});
