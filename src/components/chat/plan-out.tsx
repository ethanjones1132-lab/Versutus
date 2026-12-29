import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { BackendLogo } from '@/components/brand/backend-logo';
import { BotFigureAt } from '@/components/chat/reply/reply-figure';
import { BaseSheet, Icon, PressableScale, Text } from '@/components/ui';
import { EffortStops } from '@/components/usage/effort-stops';
import { Palette } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { modelPickerName, scopeModelsToBackend } from '@/lib/gateway/model-selection';
import { haptics } from '@/lib/haptics';
import { glow } from '@/lib/motion/glow';
import { hexAlpha } from '@/lib/stage/composer-light';
import { offeredPlans, outTitle, plansElsewhere, type CarryRow, type OfferedPlan } from '@/lib/usage/carry';
import { markOpened, wasOpened } from '@/lib/usage/opened';
import { planDisplayName, planOfModel } from '@/lib/usage/plans';
import type { OutOfPlan } from '@/lib/usage/quota';
import type { PlanId, UsageReading } from '@/lib/usage/types';

export type CarryChoice = { modelId: string; providerId?: string; effort: string | undefined };
export type CarryResult = 'sent' | 'failed' | 'gone';

export type PlanOutProps = {
  outage: OutOfPlan;
  gatewayId: string;
  botId: string | undefined;
  botName?: string;
  backendId: string | undefined;
  /** The shared reading; null for an old Gate or before it was read. */
  reading: UsageReading | null;
  /** No read is out, so what is offered will not move under the finger. */
  ready: boolean;
  /** Every tool's models; the sheet offers this tool's and names the rest. */
  loadRows: () => Promise<readonly CarryRow[]>;
  /** What a tool is called, from its id. */
  toolName?: (backendId: string) => string;
  keptEffort: string | undefined;
  /** The chat is the screen in front. */
  focused: boolean;
  /** Another sheet is up. */
  blocked: boolean;
  /** Counts taps on the reply's line, which reopens the sheet. */
  ask: number;
  onCarryOn: (choice: CarryChoice) => Promise<CarryResult>;
  onTellMe: () => Promise<string>;
  now?: () => Date;
  locale?: string;
};

const PLAN_MARK: Record<PlanId, string> = {
  chatgpt: 'codex', claude: 'claude', 'opencode-go': 'opencode', grok: 'grok', antigravity: 'antigravity',
};

/** The effort a row would run with: the wished one, else its own default. */
function effortOn(row: CarryRow | undefined, wished: string | undefined): string | undefined {
  const efforts = row?.efforts ?? [];
  if (wished && efforts.includes(wished)) return wished;
  return row?.defaultEffort && efforts.includes(row.defaultEffort) ? row.defaultEffort : undefined;
}

const nameOf = (row: CarryRow) => modelPickerName(row);

function Pill({ label, onPress, light, bell }: { label: string; onPress: () => void; light?: boolean; bell?: boolean }) {
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.pill, light ? styles.pillLight : styles.pillDark]}>
      {bell ? (
        <Icon name={{ ios: 'bell', android: 'notifications', web: 'notifications' }} size={18} color="textPrimary" />
      ) : null}
      <Text style={[styles.strong, light ? styles.pillLightText : null]}>{label}</Text>
    </PressableScale>
  );
}

/**
 * The sheet for a reply that failed because a plan is out. It opens by itself
 * once per reply, then only from the reply's line. Carry on hands the choice
 * back once; nothing here sends.
 */
export function PlanOut(props: PlanOutProps) {
  const {
    outage, gatewayId, botId, botName, backendId, reading, ready, loadRows,
    keptEffort, focused, blocked, ask, onCarryOn, onTellMe, now = () => new Date(), locale,
    toolName = (id: string) => id,
  } = props;
  const reply = `${gatewayId}:${outage.turnId}`;
  const planId = outage.planId ?? planOfModel(outage.model ?? null, backendId);
  const crest = useBotCrest(botId ?? '', botName);
  const tone = botId ? crest.tone : { from: Palette.accent, to: Palette.accentDeep };

  const [loaded, setLoaded] = useState<{ reply: string; rows: readonly CarryRow[] } | null>(null);
  const rows = loaded?.reply === reply ? loaded.rows : null;
  const loadRef = useRef(loadRows);
  useEffect(() => {
    loadRef.current = loadRows;
  });
  useEffect(() => {
    let live = true;
    void loadRef.current().then(
      (next) => live && setLoaded({ reply, rows: next }),
      () => live && setLoaded({ reply, rows: [] }),
    );
    return () => {
      live = false;
    };
  }, [reply]);

  const usable = Boolean(planId && reading && rows);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [asked, setAsked] = useState(ask);
  if (ask !== asked) {
    setAsked(ask);
    setOpenFor(reply);
  }
  const mayOpen = usable && ready && focused && !blocked;
  useEffect(() => {
    if (!mayOpen) return;
    let live = true;
    void wasOpened(reply).then((seen) => {
      if (!live || seen) return;
      setOpenFor(reply);
      void markOpened(reply);
    });
    return () => {
      live = false;
    };
  }, [mayOpen, reply]);

  const [picked, setPicked] = useState<PlanId | null>(null);
  const [models, setModels] = useState<Partial<Record<PlanId, string>>>({});
  const [wished, setWished] = useState<string | undefined>(keptEffort);
  const [page, setPage] = useState<{ modelId: string; effort: string | undefined } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const busy = useRef(false);

  const visible = openFor === reply && usable;
  if (!planId || !rows || !reading) return null;

  const offered = offeredPlans({ rows: scopeModelsToBackend([...rows], backendId), backendId, reading, outPlan: planId });
  const elsewhere = plansElsewhere({ rows, backendId, reading, outPlan: planId });
  const chosen = offered.find((plan) => plan.id === picked) ?? offered[0];
  const rowOf = (plan: OfferedPlan, id: string | undefined) =>
    plan.models.find((row) => row.id === id) ?? plan.models[0]!;
  const row = chosen ? rowOf(chosen, models[chosen.id]) : undefined;
  const effort = effortOn(row, wished);

  const close = () => {
    setOpenFor(null);
    setPage(null);
    setSaid(null);
  };

  async function carryOn() {
    if (!row || busy.current) return;
    busy.current = true;
    setSaid(null);
    void haptics.light();
    try {
      const result = await onCarryOn({ modelId: row.id, providerId: row.providerId, effort });
      if (result === 'failed') setSaid('That model could not be set, so nothing was sent.');
      else close();
    } finally {
      busy.current = false;
    }
  }

  async function tellMe() {
    if (busy.current) return;
    busy.current = true;
    void haptics.light();
    try {
      setSaid(await onTellMe());
    } finally {
      busy.current = false;
    }
  }

  const soft = { color: hexAlpha(Palette.textPrimary, 0.82) };
  const lit = (from: number, to: number) =>
    glow(`linear-gradient(100deg, ${hexAlpha(tone.from, from)}, ${hexAlpha(tone.from, to)})`);
  const chevron = { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' } as const;
  const tick = (
    <View style={[styles.tick, { backgroundColor: tone.from }]}>
      <Icon name={{ ios: 'checkmark', android: 'check', web: 'check' }} size={14} color="textInverse" />
    </View>
  );

  const draft = page && chosen ? rowOf(chosen, page.modelId) : undefined;

  const first = (
    <View style={styles.list}>
      {offered.map((plan) => {
        const open = plan.id === chosen?.id;
        return (
          <View
            key={plan.id}
            style={[styles.card, open && styles.cardOpen, open && lit(0.34, 0.14), open && { boxShadow: `inset 0px 1px 0px ${hexAlpha(tone.from, 0.5)}` }]}>
            <PressableScale
              onPress={() => {
                void haptics.selection();
                setPicked(plan.id);
                setWished(effortOn(rowOf(plan, models[plan.id]), wished) ?? wished);
              }}
              accessibilityRole="radio"
              accessibilityState={{ checked: open }}
              accessibilityLabel={`${planDisplayName(plan.id)}, ${plan.room}`}
              style={styles.plan}>
              <BackendLogo backend={{ id: PLAN_MARK[plan.id] }} size={40} />
              <View style={styles.fill}>
                <Text style={styles.name}>{planDisplayName(plan.id)}</Text>
                <Text variant="caption" color="secondary" style={open ? soft : undefined}>{plan.room}</Text>
              </View>
              {open ? tick : null}
            </PressableScale>
            {open && row ? (
              <>
                <PressableScale
                  onPress={() => {
                    void haptics.selection();
                    setPage({ modelId: row.id, effort });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Model, ${nameOf(row)}`}
                  style={[styles.model, { borderTopColor: hexAlpha(tone.from, 0.22) }]}>
                  <Text color="secondary" style={[styles.fill, soft]}>Model</Text>
                  <Text style={styles.strong}>{nameOf(row)}</Text>
                  <Icon name={chevron} size={17} color="textSecondary" />
                </PressableScale>
                {row.efforts?.length ? (
                  <View style={[styles.effort, { borderTopColor: hexAlpha(tone.from, 0.22) }]}>
                    <EffortStops efforts={row.efforts} value={effort ?? ''} onChange={setWished} color={tone.from} onTone />
                  </View>
                ) : null}
              </>
            ) : null}
          </View>
        );
      })}
    </View>
  );

  const second = draft && page ? (
    <View style={styles.list}>
      {chosen!.models.map((option) => {
        const on = option.id === draft.id;
        return (
          <PressableScale
            key={option.id}
            onPress={() => {
              void haptics.selection();
              setPage({ modelId: option.id, effort: effortOn(option, page.effort) });
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={nameOf(option)}
            style={[styles.card, styles.option, on && lit(0.34, 0.14)]}>
            <View style={styles.fill}>
              <Text style={styles.name}>{nameOf(option)}</Text>
              {option.description ? (
                <Text variant="caption" color="secondary" style={on ? soft : undefined}>{option.description}</Text>
              ) : null}
            </View>
            {on ? tick : null}
          </PressableScale>
        );
      })}
      {draft.efforts?.length ? (
        <View style={styles.looseEffort}>
          <EffortStops
            efforts={draft.efforts}
            value={page.effort ?? effortOn(draft, undefined) ?? ''}
            onChange={(next) => setPage({ modelId: draft.id, effort: next })}
            color={tone.from}
          />
        </View>
      ) : null}
    </View>
  ) : null;

  const footer = draft ? (
    <Pill
      light
      label={`Use ${nameOf(draft)}`}
      onPress={() => {
        setModels((current) => ({ ...current, [chosen!.id]: draft.id }));
        setWished(page!.effort ?? effortOn(draft, undefined));
        setPage(null);
      }}
    />
  ) : (
    <View style={styles.pills}>
      <Pill bell label="Tell me then" onPress={() => void tellMe()} />
      {chosen ? <Pill light label="Carry on" onPress={() => void carryOn()} /> : null}
    </View>
  );

  return (
    <BaseSheet
      visible={visible}
      title={draft ? planDisplayName(chosen!.id) : outTitle(planId, outage.resetsAt, reading, now(), locale)}
      note={
        draft
          ? `Included in your plan, ${chosen!.room}`
          : chosen
            ? 'Your message is safe. Carry on with another plan.'
            : 'Your message is safe.'
      }
      tone={tone}
      hero={draft ? undefined : <BotFigureAt botId={botId} size={96} />}
      onBack={draft ? () => setPage(null) : undefined}
      onClose={close}
      footer={footer}>
      <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
        {draft ? second : first}
        {!draft && elsewhere.length ? (
          <View style={styles.elsewhere}>
            {elsewhere.map((plan) => (
              <Text key={plan.id} color="secondary">
                {`${planDisplayName(plan.id)}, ${plan.room}, in ${plan.tools.map(toolName).join(' or ')}.`}
              </Text>
            ))}
            <Text variant="caption" color="secondary">A chat there uses it.</Text>
          </View>
        ) : null}
        {said ? (
          <View accessibilityLiveRegion="polite">
            <Text style={styles.said}>{said}</Text>
          </View>
        ) : null}
      </ScrollView>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  list: { paddingTop: 6 },
  elsewhere: { gap: 4, paddingTop: 14, paddingHorizontal: 4 },
  card: { borderRadius: 24, paddingHorizontal: 16, marginTop: 10, backgroundColor: hexAlpha(Palette.textPrimary, 0.06) },
  cardOpen: { paddingBottom: 16 },
  plan: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 76, paddingVertical: 8 },
  option: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 70, paddingVertical: 10 },
  fill: { flex: 1, minWidth: 0 },
  name: { fontSize: 16.5, fontWeight: '600' },
  strong: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  tick: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  model: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 50, borderTopWidth: StyleSheet.hairlineWidth },
  effort: { paddingTop: 13, borderTopWidth: StyleSheet.hairlineWidth },
  looseEffort: { paddingHorizontal: 16, paddingTop: 16 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  pill: {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    borderRadius: 26,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  pillDark: { backgroundColor: hexAlpha(Palette.textPrimary, 0.09) },
  pillLight: { backgroundColor: '#eceaf8' },
  pillLightText: { color: Palette.textInverse },
  said: { textAlign: 'center', paddingTop: 12 },
});
