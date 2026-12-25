import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { useGateway } from '@/context/gateway-provider';
import { useSessionSpend } from '@/hooks/use-session-spend';
import {
  BUDGETS_UNREAD,
  loadBudgets,
  saveBudgets,
  setBotBudget,
  type BotBudgets,
} from '@/lib/gateway/budgets';
import {
  readBotSpend,
  type BotSpendReport,
  type BotSpendSource,
} from '@/lib/gateway/spend-report';

const BOT_SPEND_WAVE_MIN_INTERVAL_MS = 60_000;

type GatewayRead<T> = { gatewayId: string | undefined; value: T };

export type GatewaySpend = ReturnType<typeof useGatewaySpendState>;

const SpendContext = createContext<GatewaySpend | null>(null);

/** One catalogue read and one Bot wave for every Usage screen on this visit. */
export function GatewaySpendProvider({ children }: { children: ReactNode }) {
  const value = useGatewaySpendState(true);
  return createElement(SpendContext.Provider, { value }, children);
}

export function useGatewaySpend(): GatewaySpend {
  const shared = useContext(SpendContext);
  const local = useGatewaySpendState(shared == null);
  return shared ?? local;
}

function useGatewaySpendState(enabled: boolean) {
  const {
    status,
    listBots,
    readBotSessions,
    canReadBotSessions,
    activeGateway,
    retryAutoConnect,
  } = useGateway();
  const gatewayId = activeGateway?.id;
  const { state, readError, retrySpendRead } = useSessionSpend(enabled);
  const [botReport, setBotReport] = useState<GatewayRead<BotSpendReport> | null>(null);
  /** The PC whose Bots could not be asked, which is not the same as still asking. */
  const [botsUnread, setBotsUnread] = useState<string | undefined>(undefined);
  const [budgets, setBudgets] = useState<BotBudgets>({});
  const [budgetsStatus, setBudgetsStatus] = useState<'pending' | 'loaded' | 'unread'>('pending');
  const report = botReport && botReport.gatewayId === gatewayId ? botReport.value : null;
  const loadedBudgets = useRef<BotBudgets | null>(null);
  const budgetsReadGeneration = useRef(0);

  const readStoredBudgets = useCallback(() => {
    if (!enabled) return;
    const generation = budgetsReadGeneration.current + 1;
    budgetsReadGeneration.current = generation;
    void loadBudgets().then((stored) => {
      if (generation !== budgetsReadGeneration.current) return;
      if (stored === BUDGETS_UNREAD) {
        setBudgetsStatus('unread');
        return;
      }
      loadedBudgets.current = stored;
      setBudgets(stored);
      setBudgetsStatus('loaded');
    });
  }, [enabled]);

  useEffect(() => {
    readStoredBudgets();
    return () => {
      budgetsReadGeneration.current += 1;
    };
  }, [readStoredBudgets]);

  const handleSetBudget = (botId: string, cap: number | undefined) => {
    const budgetGatewayId = activeGateway?.id;
    if (!budgetGatewayId || budgetsStatus !== 'loaded') return;
    setBudgets((previous) => setBotBudget(previous, budgetGatewayId, botId, cap));
  };

  useEffect(() => {
    if (!enabled) return;
    if (budgetsStatus !== 'loaded' || loadedBudgets.current === budgets) return;
    void saveBudgets(budgets);
  }, [budgets, budgetsStatus, enabled]);

  const botWave = useRef<{
    controller: AbortController | null;
    running: boolean;
    completedAt: number;
    gatewayId: string | undefined;
  }>({ controller: null, running: false, completedAt: 0, gatewayId: undefined });

  useEffect(() => {
    const ledger = botWave.current;
    ledger.controller?.abort();
    ledger.controller = null;
    ledger.running = false;
    ledger.completedAt = 0;
    ledger.gatewayId = gatewayId;
  }, [gatewayId]);

  const runBotSpendWave = useCallback(() => {
    if (!enabled) return;
    const ledger = botWave.current;
    if (ledger.gatewayId !== gatewayId) return;
    if (ledger.running) return;
    if (ledger.completedAt !== 0 && Date.now() - ledger.completedAt < BOT_SPEND_WAVE_MIN_INTERVAL_MS) {
      return;
    }
    ledger.controller?.abort();
    const controller = new AbortController();
    ledger.controller = controller;
    ledger.running = true;
    const source: BotSpendSource = canReadBotSessions ? { listBots, readBotSessions } : { listBots };
    void readBotSpend(source, { signal: controller.signal })
      .then((read) => {
        if (controller.signal.aborted) return;
        setBotReport({ gatewayId, value: read });
        setBotsUnread(undefined);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setBotReport(null);
        setBotsUnread(gatewayId);
      })
      .finally(() => {
        if (ledger.controller !== controller) return;
        ledger.controller = null;
        ledger.running = false;
        if (!controller.signal.aborted) ledger.completedAt = Date.now();
      });
  }, [canReadBotSessions, enabled, gatewayId, listBots, readBotSessions]);

  const connected = status === 'connected';

  useEffect(() => {
    if (!enabled || !connected) return;
    runBotSpendWave();
  }, [connected, enabled, gatewayId, runBotSpendWave]);

  useEffect(() => () => botWave.current.controller?.abort(), []);

  return {
    status,
    activeGateway,
    retryAutoConnect,
    state,
    readError,
    retrySpendRead,
    report,
    botsUnread: botsUnread !== undefined && botsUnread === gatewayId,
    budgets,
    budgetsStatus,
    handleSetBudget,
    readStoredBudgets,
  };
}
