import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BaseSheet, Button, PressableScale, Text } from '@/components/ui';
import { FontFamily } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { useRoutines } from '@/context/routines-provider';
import { useTokens } from '@/hooks/use-tokens';
import { keyValueStorage } from '@/lib/storage/key-value';

/** The exact paragraph the Gate adds to the end of what a routine is asked. */
export const HEADLINE_ASK = 'Start your final answer with one line: "Headline: " and what you found or did, in plain words, under 90 characters. If you could not do the job, make that line "Could not do it: " and why. If there is nothing to report, answer the way you normally would.';

export const ASK_NOT_NOW_PREFIX = 'versutus:ask-headlines:not-now:';
export const AMBER = '#ECD08F';

export function askNotNowKey(gatewayId: string): string {
  return `${ASK_NOT_NOW_PREFIX}${gatewayId}`;
}

/** What this phone remembers for one PC after “Not now”. */
export function parseNotNow(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0);
  } catch {
    return [];
  }
}

async function readNotNow(gatewayId: string): Promise<string[]> {
  try {
    return parseNotNow(await keyValueStorage.getItem(askNotNowKey(gatewayId)));
  } catch {
    return [];
  }
}

export type AskHeadlinesCardProps = {
  /** Whether the Results page showing it is in front. Defaults to true. */
  active?: boolean;
};

/**
 * The card on Results that offers to ask a Bot's own routines to open their
 * answers with a headline. “Not now” hides it on this phone for this PC until
 * a routine that was not dismissed becomes eligible.
 */
export function AskHeadlinesCard({ active = true }: AskHeadlinesCardProps) {
  const { activeGateway, activeManifest } = useGateway();
  if (!active || !activeGateway || !activeManifest?.endpoints?.results) return null;
  return <HeadlineOffer key={activeGateway.id} gatewayId={activeGateway.id} />;
}

function HeadlineOffer({ gatewayId }: { gatewayId: string }) {
  const tokens = useTokens();
  const { routines, askHeadlines } = useRoutines();
  const [dismissed, setDismissed] = useState<string[] | null>(null);
  const [changed, setChanged] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void readNotNow(gatewayId).then((keys) => {
      if (alive) setDismissed(keys);
    });
    return () => {
      alive = false;
    };
  }, [gatewayId]);

  const eligible = useMemo(
    () => (routines ?? []).filter((item) =>
      item.source === 'backend' && !item.paused && item.asks === false && !changed.includes(item.key)),
    [changed, routines],
  );
  const show = dismissed !== null && eligible.some((item) => !dismissed.includes(item.key));

  const closeSheet = useCallback(() => {
    if (busy) return;
    setOpen(false);
    setProblem(null);
  }, [busy]);

  const onNotNow = useCallback(() => {
    const keys = [...new Set([...(dismissed ?? []), ...eligible.map((item) => item.key)])];
    setDismissed(keys);
    setOpen(false);
    setProblem(null);
    void keyValueStorage.setItem(askNotNowKey(gatewayId), JSON.stringify(keys)).catch(() => undefined);
  }, [dismissed, eligible, gatewayId]);

  const onAdd = useCallback(async () => {
    if (busy || eligible.length === 0) return;
    const keys = eligible.map((item) => item.key);
    setBusy(true);
    setProblem(null);
    try {
      const outcome = await askHeadlines(keys, true);
      const made = new Set(outcome.changed);
      const failures = new Map(outcome.failed.map(({ routine, message }) => [routine, message]));
      const refused = eligible.filter(({ key }) => !made.has(key) || failures.has(key));
      setChanged((previous) => [...previous, ...outcome.changed.filter((key) => !failures.has(key))]);
      if (refused.length > 0) {
        const names = refused.map(({ key, name }) => {
          const message = failures.get(key);
          return message ? `${name}: ${message}` : name;
        });
        setProblem(`Couldn’t change: ${names.join('; ')}`);
      } else {
        setOpen(false);
      }
    } catch (caught) {
      setProblem(caught instanceof Error && caught.message
        ? caught.message
        : 'Couldn’t change the headline setting.');
    } finally {
      setBusy(false);
    }
  }, [askHeadlines, busy, eligible]);

  if (!show && !open) return null;
  const count = eligible.length;
  const countLine = count === 1
    ? '1 routine doesn’t start with a headline.'
    : `${count} routines don’t start with a headline.`;

  return (
    <>
      {show ? <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`Start with a headline, ${count} ${count === 1 ? 'routine' : 'routines'}`}
        onPress={() => {
          setProblem(null);
          setOpen(true);
        }}
        style={[styles.card, { backgroundColor: tokens.backgroundElevated, borderColor: tokens.border }]}>
        <Text style={[styles.cardBody, { color: tokens.textPrimary }]}>{countLine}</Text>
        <Text style={[styles.cardAction, { color: tokens.textPrimary, borderColor: tokens.border }]}>Ask them to</Text>
      </PressableScale> : null}
      <BaseSheet
        visible={open}
        title="Start with a headline"
        note="Each answer opens with one plain line."
        onClose={busy ? undefined : closeSheet}
        footer={(
          <View style={styles.actions}>
            <Button
              label="Not now"
              variant="ghost"
              disabled={busy}
              onPress={onNotNow}
              style={styles.action}
            />
            <Button
              label={`Add it to ${count}`}
              variant="primary"
              busy={busy}
              disabled={busy || count === 0}
              onPress={() => {
                void onAdd();
              }}
              style={styles.action}
            />
          </View>
        )}>
        <View style={styles.sheet}>
          <View style={styles.names}>
            {eligible.map((item) => (
              <Text key={item.key} style={[styles.name, { color: tokens.textPrimary }]}>{item.name}</Text>
            ))}
          </View>
          <View style={[styles.askBox, { backgroundColor: tokens.background, borderColor: tokens.border }]}>
            <Text style={[styles.askLabel, { color: tokens.textSecondary }]}>What it adds</Text>
            <Text selectable style={[styles.askText, { color: tokens.textPrimary }]}>{HEADLINE_ASK}</Text>
          </View>
          {problem ? (
            <View accessibilityLiveRegion="polite">
              <Text style={styles.problem}>{problem}</Text>
            </View>
          ) : null}
        </View>
      </BaseSheet>
    </>
  );
}

export default AskHeadlinesCard;

const styles = StyleSheet.create({
  card: {
    minHeight: 72,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 18,
    paddingVertical: 15,
    marginBottom: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  cardAction: {
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 14,
    lineHeight: 20,
    borderRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    maxWidth: '47%',
  },
  cardBody: {
    flex: 1,
    fontSize: 14.5,
    lineHeight: 20,
  },
  sheet: {
    gap: 16,
  },
  names: {
    gap: 7,
  },
  name: {
    fontFamily: FontFamily.sans,
    fontSize: 16,
    lineHeight: 22,
  },
  askBox: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  askLabel: {
    fontSize: 13.5,
    lineHeight: 18,
  },
  askText: {
    fontFamily: FontFamily.mono,
    fontSize: 13.5,
    lineHeight: 20,
  },
  problem: {
    fontSize: 14.5,
    lineHeight: 20,
    color: AMBER,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  action: {
    flex: 1,
  },
});
