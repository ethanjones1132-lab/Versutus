import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useGateway } from '@/context/gateway-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import type { RoutineScope } from '@/lib/gateway/activity-feed';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { loadWorkflows, workflowRevision, workflowStorage } from '@/lib/gateway/workflows';
import {
  createAutomationClient,
  transportFromFetch,
  type AutomationClient,
  type RoutineDraft,
} from '@/lib/routines/automation-client';
import type { AutomationRun, AutomationStep, GateRoutine } from '@/lib/routines/automation-types';
import {
  addStepToBackendRoutine,
  disconnectedBoard,
  duplicateDraft,
  EMPTY_HELD,
  nextReadMs,
  openGateWork,
  boardForGateway,
  readRoutineBoard,
  sameRead,
  settleBoard,
  type AddedStep,
  type HeldBoard,
  type RoutineItem,
} from '@/lib/routines/routine-list';
import { importChangedWorkflows, type ImportStamp } from '@/lib/routines/workflow-import';

export type RoutinesValue = {
  state: HeldBoard['state'];
  error?: string;
  routines: RoutineItem[];
  running: AutomationRun[];
  results: AutomationRun[];
  unreadable: number;
  /** Phone workflows the PC has already confirmed. The copy on the phone stays. */
  movedIds: readonly string[];
  refresh: () => Promise<void>;
  /** True only while a page that shows a routine in progress is open. */
  setRunningPage: (open: boolean) => void;
  create: (draft: RoutineDraft) => Promise<GateRoutine>;
  update: (id: string, patch: Partial<RoutineDraft>) => Promise<GateRoutine>;
  remove: (item: RoutineItem) => Promise<void>;
  duplicate: (item: RoutineItem) => Promise<GateRoutine>;
  /** Start a saved routine. A Gate routine returns its result; one on the Bot does not. */
  runRoutine: (item: RoutineItem, input?: string) => Promise<AutomationRun | void>;
  pause: (item: RoutineItem) => Promise<void>;
  resume: (item: RoutineItem) => Promise<void>;
  tryIt: (draft: { name: string; steps: AutomationStep[]; input?: string }) => Promise<AutomationRun>;
  /** Read one result. This is not `runRoutine`. */
  readRun: (id: string) => Promise<AutomationRun>;
  pauseRun: (id: string) => Promise<AutomationRun>;
  resumeRun: (id: string) => Promise<AutomationRun>;
  stopRun: (id: string) => Promise<AutomationRun>;
  retryRun: (id: string) => Promise<AutomationRun>;
  addStep: (item: RoutineItem, prompt: string) => Promise<AddedStep>;
};

const RoutinesContext = createContext<RoutinesValue | null>(null);

export function useRoutines(): RoutinesValue {
  const value = useContext(RoutinesContext);
  if (!value) throw new Error('useRoutines must be used within RoutinesProvider');
  return value;
}

const UPDATE_THE_GATE = 'Update the Gate to build routines with steps.';

function jobScope(item: RoutineItem): RoutineScope {
  return {
    ...(item.backendId ? { backendId: item.backendId } : {}),
    ...(item.botId ? { botId: item.botId } : {}),
  };
}

function cleared(gatewayId: string): HeldBoard {
  return { gatewayId, state: 'loading', routines: [], running: [], results: [], unreadable: 0 };
}

export function RoutinesProvider({ children }: { children: ReactNode }) {
  const { activeGateway, status, activeManifest, gatewayFetch, botJobs } = useGateway();
  const foreground = useAppForeground();
  const [board, setBoard] = useState<HeldBoard>(EMPTY_HELD);
  const [moved, setMoved] = useState<{ gatewayId: string | null; ids: readonly string[] }>({
    gatewayId: null,
    ids: [],
  });
  const [runningPage, setRunningPageState] = useState(false);
  const tokenRef = useRef(0);
  const gatewayIdRef = useRef<string | null>(null);
  const foregroundRef = useRef(foreground);
  const movedFor = useRef<string | null>(null);
  const importStamp = useRef<ImportStamp | null>(null);
  const mounted = useRef(true);
  const gatewayId = activeGateway?.id ?? null;
  const connected = status === 'connected' && gatewayId !== null;
  const automations = Boolean(activeManifest?.endpoints?.automations);
  const offline = `Can’t reach ${gatewayName(activeGateway)}`;
  const declarations = useMemo(
    () => (activeManifest?.backends ?? []).map((backend) => ({
      id: backend.id,
      capabilities: backend.capabilities ?? [],
    })),
    [activeManifest],
  );
  const client = useMemo(
    () => createAutomationClient(transportFromFetch(gatewayFetch)),
    [gatewayFetch],
  );
  const live = useRef({ automations, connected, offline, client });

  useEffect(() => {
    gatewayIdRef.current = gatewayId;
    foregroundRef.current = foreground;
    live.current = { automations, connected, offline, client };
  });

  const refresh = useCallback(async () => {
    const id = gatewayIdRef.current;
    const line = live.current.offline;
    if (!live.current.connected || !id) {
      importStamp.current = null;
      if (!mounted.current) return;
      setBoard((prev) => disconnectedBoard(prev, id, line));
      if (movedFor.current !== id) {
        movedFor.current = id;
        setMoved({ gatewayId: id, ids: [] });
      }
      return;
    }
    if (movedFor.current !== id) {
      movedFor.current = id;
      setMoved({ gatewayId: id, ids: [] });
      setBoard((prev) => (prev.gatewayId === id ? prev : cleared(id)));
    }
    if (!foregroundRef.current) return;
    const token = ++tokenRef.current;
    const started = { gatewayId: id, token };
    const routes = transportFromFetch(gatewayFetch);
    const bound = live.current.client;
    let outcome: Parameters<typeof settleBoard>[3];
    try {
      const next = await readRoutineBoard({
        automations: live.current.automations,
        transport: routes,
        readBackendFeed: () => routes.request('GET', '/v1/routines'),
        declarations,
      });
      outcome = { ok: true, board: next };
    } catch (error) {
      outcome = { ok: false, error };
    }
    const current = { gatewayId: gatewayIdRef.current ?? '', token: tokenRef.current };
    if (!mounted.current || !sameRead(started, current)) return;
    setBoard((prev) => settleBoard(prev, started, current, outcome, line));
    if (!outcome.ok || outcome.board.state !== 'ready') return;
    try {
      const imported = await importChangedWorkflows({
        gatewayId: id,
        revision: workflowRevision(id),
        stamp: importStamp.current,
        load: () => loadWorkflows(id),
        store: workflowStorage,
        send: (drafts) => bound.importMany(drafts),
      });
      if (gatewayIdRef.current !== id || tokenRef.current !== token) return;
      importStamp.current = imported.stamp;
      if (imported.movedIds) setMoved({ gatewayId: id, ids: imported.movedIds });
    } catch {
      // The next read tries again. A workflow is marked only after the PC confirms it.
    }
  }, [declarations, gatewayFetch]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, connected, automations, gatewayId, foreground]);

  useEffect(() => {
    if (runningPage && foreground) void refresh();
  }, [runningPage, foreground, refresh]);

  useEffect(() => {
    const ms = nextReadMs({
      foreground,
      runningPage,
      somethingRunning: openGateWork(board.running),
    });
    if (ms == null || board.state === 'loading') return undefined;
    const timer = setInterval(() => {
      void refresh();
    }, ms);
    return () => clearInterval(timer);
  }, [foreground, runningPage, board.running, board.state, refresh]);

  const setRunningPage = useCallback((open: boolean) => {
    setRunningPageState(open);
  }, []);

  const requireGate = useCallback((): AutomationClient => {
    if (!live.current.connected) throw new Error(live.current.offline);
    if (!live.current.automations) throw new Error(UPDATE_THE_GATE);
    return live.current.client;
  }, []);

  const requireReachable = useCallback(() => {
    if (!live.current.connected) throw new Error(live.current.offline);
  }, []);

  const after = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    const result = await work();
    await refresh();
    return result;
  }, [refresh]);

  const create = useCallback(
    (draft: RoutineDraft) => after(() => requireGate().create(draft)),
    [after, requireGate],
  );
  const update = useCallback(
    (id: string, patch: Partial<RoutineDraft>) => after(() => requireGate().update(id, patch)),
    [after, requireGate],
  );
  const remove = useCallback((item: RoutineItem) => after(async () => {
    requireReachable();
    if (!item.can.remove) throw new Error('This routine can’t be removed.');
    if (item.source === 'backend') await botJobs.remove(item.id, jobScope(item));
    else await requireGate().remove(item.id);
  }), [after, botJobs, requireGate, requireReachable]);
  const duplicate = useCallback(
    (item: RoutineItem) => after(() => requireGate().create(duplicateDraft(item))),
    [after, requireGate],
  );
  const runRoutine = useCallback((item: RoutineItem, input?: string) => after(async () => {
    requireReachable();
    if (!item.can.run) throw new Error('This routine can’t be run from here.');
    if (item.source === 'backend') {
      await botJobs.run(item.id, jobScope(item));
      return;
    }
    return requireGate().run(item.id, input);
  }), [after, botJobs, requireGate, requireReachable]);
  const pause = useCallback((item: RoutineItem) => after(async () => {
    requireReachable();
    if (!item.can.pause) throw new Error('This routine can’t be paused.');
    if (item.source === 'backend') await botJobs.pause(item.id, true, jobScope(item));
    else await requireGate().pause(item.id);
  }), [after, botJobs, requireGate, requireReachable]);
  const resume = useCallback((item: RoutineItem) => after(async () => {
    requireReachable();
    if (!item.can.pause) throw new Error('This routine can’t be resumed.');
    if (item.source === 'backend') await botJobs.pause(item.id, false, jobScope(item));
    else await requireGate().resume(item.id);
  }), [after, botJobs, requireGate, requireReachable]);
  const tryIt = useCallback(
    (draft: { name: string; steps: AutomationStep[]; input?: string }) => after(() => requireGate().tryIt(draft)),
    [after, requireGate],
  );
  const readRun = useCallback((id: string) => requireGate().readRun(id), [requireGate]);
  const pauseRun = useCallback((id: string) => after(() => requireGate().pauseRun(id)), [after, requireGate]);
  const resumeRun = useCallback((id: string) => after(() => requireGate().resumeRun(id)), [after, requireGate]);
  const stopRun = useCallback((id: string) => after(() => requireGate().stopRun(id)), [after, requireGate]);
  const retryRun = useCallback((id: string) => after(() => requireGate().retryRun(id)), [after, requireGate]);
  const addStep = useCallback((item: RoutineItem, prompt: string) => after(async () => {
    const gate = requireGate();
    requireReachable();
    return addStepToBackendRoutine({
      item,
      prompt,
      create: (draft) => gate.create(draft),
      removeBackend: (row) => botJobs.remove(row.id, jobScope(row)),
      pauseGate: async (routineId) => {
        await gate.pause(routineId);
      },
    });
  }), [after, botJobs, requireGate, requireReachable]);

  const value = useMemo<RoutinesValue>(() => {
    const shown = boardForGateway(board, gatewayId, offline, connected);
    const movedIds = moved.gatewayId === gatewayId ? moved.ids : [];
    return {
      state: shown.state,
      ...(shown.error ? { error: shown.error } : {}),
      routines: shown.routines,
      running: shown.running,
      results: shown.results,
      unreadable: shown.unreadable,
      movedIds,
      refresh,
      setRunningPage,
      create,
      update,
      remove,
      duplicate,
      runRoutine,
      pause,
      resume,
      tryIt,
      readRun,
      pauseRun,
      resumeRun,
      stopRun,
      retryRun,
      addStep,
    };
  }, [
    addStep,
    board,
    connected,
    gatewayId,
    moved,
    offline,
    create,
    duplicate,
    pause,
    pauseRun,
    readRun,
    refresh,
    remove,
    resume,
    resumeRun,
    retryRun,
    runRoutine,
    setRunningPage,
    stopRun,
    tryIt,
    update,
  ]);

  return <RoutinesContext.Provider value={value}>{children}</RoutinesContext.Provider>;
}
