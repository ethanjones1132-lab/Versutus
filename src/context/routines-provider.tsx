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
import { gatewayName } from '@/lib/gateway/gateway-name';
import { cancelRoutineNotification, syncRoutineNotification } from '@/lib/notifications/routine-sync';
import { loadWorkflows, workflowRevision, workflowStorage } from '@/lib/gateway/workflows';
import {
  createAutomationClient,
  transportFromFetch,
  type AutomationClient,
  type RoutineDraft,
} from '@/lib/routines/automation-client';
import type { AutomationRun, AutomationStep, GateRoutine } from '@/lib/routines/automation-types';
import {
  backendScope,
  disconnectedBoard,
  duplicateDraft,
  EMPTY_HELD,
  nextReadMs,
  openGateWork,
  boardForGateway,
  readRoutineBoard,
  sameRead,
  settleBoard,
  type HeldBoard,
  type RoutineItem,
} from '@/lib/routines/routine-list';
import { OLD_GATE, saveRoutine, type Saved } from '@/lib/routines/save-plan';
import { importChangedWorkflows, type ImportStamp } from '@/lib/routines/workflow-import';

export type RoutinesValue = {
  state: HeldBoard['state'];
  error?: string;
  routines: RoutineItem[];
  running: AutomationRun[];
  results: AutomationRun[];
  unreadable: number;
  /** Backends that are not answering. The routines they keep are the last ones known. */
  down?: HeldBoard['down'];
  /** Phone workflows the PC has already confirmed. The copy on the phone stays. */
  movedIds: readonly string[];
  /** What could not move to the PC, in one line. */
  notMoved?: string;
  refresh: () => Promise<void>;
  /** True only while a page that shows a routine in progress is open. */
  setRunningPage: (open: boolean) => void;
  /** A new routine, or a changed one, wherever it has to be kept. */
  save: (draft: RoutineDraft, item?: RoutineItem, taggedBotId?: string | null) => Promise<Saved>;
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
};

const RoutinesContext = createContext<RoutinesValue | null>(null);

export function useRoutines(): RoutinesValue {
  const value = useContext(RoutinesContext);
  if (!value) throw new Error('useRoutines must be used within RoutinesProvider');
  return value;
}

function cleared(gatewayId: string): HeldBoard {
  return { gatewayId, state: 'loading', routines: [], running: [], results: [], unreadable: 0 };
}

export function RoutinesProvider({ children }: { children: ReactNode }) {
  const { activeGateway, status, activeManifest, gatewayFetch, botJobs } = useGateway();
  const foreground = useAppForeground();
  const [board, setBoard] = useState<HeldBoard>(EMPTY_HELD);
  const [moved, setMoved] = useState<{ gatewayId: string | null; ids: readonly string[]; notMoved?: string }>({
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
      if (imported.movedIds) setMoved({ gatewayId: id, ids: imported.movedIds, notMoved: imported.refused });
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
      somethingDown: Boolean(board.down),
    });
    if (ms == null || board.state === 'loading') return undefined;
    const timer = setInterval(() => {
      void refresh();
    }, ms);
    return () => clearInterval(timer);
  }, [foreground, runningPage, board.running, board.state, board.down, refresh]);

  const setRunningPage = useCallback((open: boolean) => {
    setRunningPageState(open);
  }, []);

  const requireGate = useCallback((): AutomationClient => {
    if (!live.current.connected) throw new Error(live.current.offline);
    if (!live.current.automations) throw new Error(OLD_GATE);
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

  const boardState = board.state;
  const save = useCallback(
    (draft: RoutineDraft, item?: RoutineItem, taggedBotId?: string | null) => after(() => {
      requireReachable();
      return saveRoutine({ state: boardState, draft, item, taggedBotId }, {
        create: (next) => requireGate().create(next),
        update: (id, next) => requireGate().update(id, next),
        pauseGate: async (id) => {
          await requireGate().pause(id);
        },
        createJob: (input, scope) => botJobs.create(input, scope),
        updateJob: async (row, input) => {
          await botJobs.update(row.id, input, backendScope(row));
          if (!row.paused) void syncRoutineNotification({ id: row.id, name: input.name, schedule: input.schedule, paused: false });
        },
        removeJob: async (row) => {
          await botJobs.remove(row.id, backendScope(row));
          void cancelRoutineNotification(row.id);
        },
      });
    }),
    [after, boardState, botJobs, requireGate, requireReachable],
  );
  const remove = useCallback((item: RoutineItem) => after(async () => {
    requireReachable();
    if (!item.can.remove) throw new Error('This routine can’t be removed.');
    if (item.source === 'backend') {
      await botJobs.remove(item.id, backendScope(item));
      void cancelRoutineNotification(item.id);
    } else await requireGate().remove(item.id);
  }), [after, botJobs, requireGate, requireReachable]);
  const duplicate = useCallback(
    (item: RoutineItem) => after(() => requireGate().create(duplicateDraft(item))),
    [after, requireGate],
  );
  const runRoutine = useCallback((item: RoutineItem, input?: string) => after(async () => {
    requireReachable();
    if (!item.can.run) throw new Error('This routine can’t be run from here.');
    if (item.source === 'backend') {
      await botJobs.run(item.id, backendScope(item));
      return;
    }
    return requireGate().run(item.id, input);
  }), [after, botJobs, requireGate, requireReachable]);
  const pause = useCallback((item: RoutineItem) => after(async () => {
    requireReachable();
    if (!item.can.pause) throw new Error('This routine can’t be paused.');
    if (item.source === 'backend') {
      await botJobs.pause(item.id, true, backendScope(item));
      void cancelRoutineNotification(item.id);
    } else await requireGate().pause(item.id);
  }), [after, botJobs, requireGate, requireReachable]);
  const resume = useCallback((item: RoutineItem) => after(async () => {
    requireReachable();
    if (!item.can.pause) throw new Error('This routine can’t be resumed.');
    if (item.source === 'backend') {
      await botJobs.pause(item.id, false, backendScope(item));
      void syncRoutineNotification({ id: item.id, name: item.name, schedule: item.schedule, paused: false });
    } else await requireGate().resume(item.id);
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

  const value = useMemo<RoutinesValue>(() => {
    const shown = boardForGateway(board, gatewayId, offline, connected);
    const movedIds = moved.gatewayId === gatewayId ? moved.ids : [];
    const notMoved = moved.gatewayId === gatewayId ? moved.notMoved : undefined;
    return {
      state: shown.state,
      ...(shown.error ? { error: shown.error } : {}),
      routines: shown.routines,
      running: shown.running,
      results: shown.results,
      unreadable: shown.unreadable,
      ...(shown.down ? { down: shown.down } : {}),
      movedIds,
      ...(notMoved ? { notMoved } : {}),
      refresh,
      setRunningPage,
      save,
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
    };
  }, [
    board,
    connected,
    gatewayId,
    moved,
    offline,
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
    save,
    setRunningPage,
    stopRun,
    tryIt,
  ]);

  return <RoutinesContext.Provider value={value}>{children}</RoutinesContext.Provider>;
}
