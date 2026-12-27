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
  const tokens = useTokens();
  const { routines, askHeadlines } = useRoutines();
  const { activeGateway, activeManifest } = useGateway();
  const gatewayId = activeGateway?.id ?? null;
  const enabled = Boolean(activeManifest?.endpoints?.results);
  const [dismissed, setDismissed] = useState<{ gatewayId: string | null; keys: string[]; loaded: boolean }>({
    gatewayId: null,
    keys: [],
    loaded: false,
  });
  const [local, setLocal] = useState<{
    gatewayId: string | null;
    changed: readonly string[];
    open: boolean;
    problem: string | null;
  }>({ gatewayId: null, changed: [], open: false, problem: null });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!active || !gatewayId) return undefined;
    let alive = true;
    void readNotNow(gatewayId).then((keys) => {
      if (alive) setDismissed({ gatewayId, keys, loaded: true });
    });
    return () => {
      alive = false;
    };
  }, [active, gatewayId]);

  const changed = useMemo(
    () => (local.gatewayId === gatewayId ? local.changed : []),
    [gatewayId, local.changed, local.gatewayId],
  );
  const open = local.gatewayId === gatewayId && local.open;
  const problem = local.gatewayId === gatewayId ? local.problem : null;
  const eligible = useMemo(
    () => (routines ?? []).filter((item) =>
      item.source === 'backend' && !item.paused && item.asks === false && !changed.includes(item.key)),
    [changed, routines],
  );
  const ready = active && gatewayId !== null && dismissed.gatewayId === gatewayId && dismissed.loaded;
  const dismissedKeys = useMemo(
    () => (dismissed.gatewayId === gatewayId ? dismissed.keys : []),
    [dismissed.gatewayId, dismissed.keys, gatewayId],
  );
  const show = active
    && enabled
    && gatewayId !== null
    && ready
    && eligible.length > 0
    && eligible.some((item) => !dismissedKeys.includes(item.key));

  const closeSheet = useCallback(() => {
    if (busy) return;
    setLocal((previous) => ({
      ...(previous.gatewayId === gatewayId
        ? previous
        : { gatewayId, changed: [], open: false, problem: null }),
      open: false,
      problem: null,
    }));
  }, [busy, gatewayId]);

  const onNotNow = useCallback(() => {
    if (!gatewayId) return;
    const keys = [...new Set([...dismissedKeys, ...eligible.map((item) => item.key)])];
    setDismissed({ gatewayId, keys, loaded: true });
    setLocal((previous) => ({
      ...(previous.gatewayId === gatewayId
        ? previous
        : { gatewayId, changed: [], open: false, problem: null }),
      open: false,
      problem: null,
    }));
    void keyValueStorage.setItem(askNotNowKey(gatewayId), JSON.stringify(keys)).catch(() => undefined);
  }, [dismissedKeys, eligible, gatewayId]);

  const onAdd = useCallback(async () => {
    if (busy || eligible.length === 0 || !gatewayId) return;
    const fromGateway = gatewayId;
    const keys = eligible.map((item) => item.key);
    setBusy(true);
    setLocal((previous) => ({
      ...(previous.gatewayId === fromGateway
        ? previous
        : { gatewayId: fromGateway, changed: [], open: false, problem: null }),
      problem: null,
    }));
    try {
      const outcome = await askHeadlines(keys, true);
      const made = new Set(outcome.changed);
      const failedByKey = new Map(outcome.failed.map((failure) => [failure.routine, failure]));
      const problems = [...new Set([
        ...keys.filter((key) => !made.has(key)),
        ...outcome.failed.map((failure) => failure.routine).filter((key) => !keys.includes(key)),
      ])];
      const named = problems.map((key) => {
        const name = (routines ?? []).find((item) => item.key === key)?.name ?? key;
        const message = failedByKey.get(key)?.message;
        return message ? `${name}: ${message}` : name;
      });
      setLocal((previous) => {
        if (previous.gatewayId !== fromGateway) return previous;
        return {
          ...previous,
          changed: [...new Set([...previous.changed, ...outcome.changed])],
          open: problems.length === 0 ? false : previous.open,
          problem: problems.length === 0 ? null : `Couldn’t change ${named.join('; ')}.`,
        };
      });
    } catch (caught) {
      const message = caught instanceof Error && caught.message
        ? caught.message
        : 'Couldn’t change the headline setting.';
      setLocal((previous) => (previous.gatewayId !== fromGateway ? previous : {
        ...previous,
        problem: message,
      }));
    } finally {
      setBusy(false);
    }
  }, [askHeadlines, busy, eligible, gatewayId, routines]);

  if (!show) return null;
  const count = eligible.length;
  const countLine = count === 1
    ? '1 routine can open with a headline.'
    : `${count} routines can open with a headline.`;

  return (
    <>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`Start with a headline, ${count} ${count === 1 ? 'routine' : 'routines'}`}
        onPress={() => {
          setLocal((previous) => ({
            ...(previous.gatewayId === gatewayId
              ? previous
              : { gatewayId, changed: [], open: false, problem: null }),
            open: true,
            problem: null,
          }));
        }}
        style={[styles.card, { backgroundColor: tokens.backgroundElevated, borderColor: tokens.border }]}>
        <Text style={[styles.cardTitle, { color: tokens.textPrimary }]}>Start with a headline</Text>
        <Text style={[styles.cardBody, { color: tokens.textSecondary }]}>{countLine}</Text>
      </PressableScale>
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
    justifyContent: 'center',
    gap: 3,
  },
  cardTitle: {
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 17,
    lineHeight: 23,
  },
  cardBody: {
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
