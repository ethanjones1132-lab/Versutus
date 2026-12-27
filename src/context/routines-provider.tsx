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
import { GatewayHttpError } from '@/lib/gateway/errors';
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
import type { HeadlineAsk, ResultPage, ResultRow } from '@/lib/routines/results';

export type RoutinesValue = {
  state: HeldBoard['state'];
  error?: string;
  routines: RoutineItem[];
  running: AutomationRun[];
  results: AutomationRun[];
  unreadable: number;
  /** Every saved result from the Gate's list. Null only when the Gate is too old to serve it. */
  everyResult: ResultRow[] | null;
  /** Whether this PC has answered with its list yet. Rows from an earlier answer stay "ready". */
  resultsRead: 'loading' | 'ready' | 'failed';
  /** Read the next older page. False when there is none, or the PC changed. */
  moreResults: () => Promise<boolean>;
  askHeadlines: (keys: readonly string[], on: boolean) => Promise<HeadlineAsk>;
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

type EveryState = {
  gatewayId: string | null;
  rows: ResultRow[];
  more: boolean;
  unreadable: number;
  legacy: boolean;
  loaded: boolean;
  failed?: boolean;
};

const EMPTY_EVERY: EveryState = {
  gatewayId: null,
  rows: [],
  more: false,
  unreadable: 0,
  legacy: false,
  loaded: false,
};

function clearedEvery(gatewayId: string | null): EveryState {
  return { gatewayId, rows: [], more: false, unreadable: 0, legacy: false, loaded: false };
}

type EveryOutcome =
  | { kind: 'legacy' }
  | { kind: 'ok'; page: ResultPage }
  | { kind: 'error'; error: unknown };

const RESULT_PAGE_LIMIT = 60;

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
  const [every, setEvery] = useState<EveryState>(EMPTY_EVERY);
  const everyRef = useRef<EveryState>(EMPTY_EVERY);
  const everyGeneration = useRef(0);
  const everyPaging = useRef(false);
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

  const putEvery = useCallback((next: EveryState) => {
    everyRef.current = next;
    setEvery(next);
  }, []);

  const resetEvery = useCallback((id: string | null) => {
    if (everyRef.current.gatewayId === id) return;
    everyGeneration.current += 1;
    everyPaging.current = false;
    putEvery(clearedEvery(id));
  }, [putEvery]);

  const refresh = useCallback(async () => {
    const id = gatewayIdRef.current;
    const line = live.current.offline;
    resetEvery(id);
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
    const generation = ++everyGeneration.current;
    everyPaging.current = false;
    const readEvery: Promise<EveryOutcome> = live.current.automations
      ? bound.results({ limit: RESULT_PAGE_LIMIT }).then(
          (page) => ({ kind: 'ok' as const, page }),
          (error: unknown) => ({ kind: 'error' as const, error }),
        )
      : Promise.resolve({ kind: 'legacy' as const });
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
    const everyOutcome = await readEvery;
    const afterEvery = { gatewayId: gatewayIdRef.current ?? '', token: tokenRef.current };
    if (mounted.current && sameRead(started, afterEvery) && generation === everyGeneration.current) {
      if (everyOutcome.kind === 'legacy') {
        putEvery({ gatewayId: id, rows: [], more: false, unreadable: 0, legacy: true, loaded: true });
      } else if (everyOutcome.kind === 'ok') {
        const page = everyOutcome.page;
        const previous = everyRef.current;
        const last = page.results[page.results.length - 1];
        const freshIds = new Set(page.results.map((row) => row.id));
        const overlap = previous.gatewayId === id && previous.rows.some((row) => freshIds.has(row.id));
        const older = page.more && overlap && last ? previous.rows.filter((row) => !freshIds.has(row.id)
          && (row.startedAt < last.startedAt || (row.startedAt === last.startedAt && row.id > last.id))) : [];
        putEvery({
          gatewayId: id,
          rows: [...page.results, ...older].slice(0, 500),
          more: page.more && (!older.length || previous.more),
          unreadable: page.unreadable,
          legacy: false,
          loaded: true,
        });
      } else if (everyOutcome.error instanceof GatewayHttpError && everyOutcome.error.status === 404) {
        putEvery({ gatewayId: id, rows: [], more: false, unreadable: 0, legacy: true, loaded: true });
      } else {
        const held = everyRef.current.gatewayId === id ? everyRef.current : clearedEvery(id);
        if (!held.loaded) putEvery({ ...held, failed: true });
      }
    }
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
  }, [declarations, gatewayFetch, putEvery, resetEvery]);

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

  const moreResults = useCallback(async (): Promise<boolean> => {
    const id = gatewayIdRef.current;
    if (!mounted.current || !id || !live.current.connected || everyPaging.current) return false;
    const state = everyRef.current;
    if (state.gatewayId !== id || state.legacy || !state.more || state.rows.length === 0) return false;
    const last = state.rows[state.rows.length - 1];
    if (!last) return false;
    const generation = everyGeneration.current;
    const bound = live.current.client;
    everyPaging.current = true;
    let page: ResultPage;
    try {
      page = await bound.results({ limit: RESULT_PAGE_LIMIT, before: last.startedAt, beforeId: last.id });
    } catch (error) {
      if (mounted.current && gatewayIdRef.current === id && everyGeneration.current === generation
        && error instanceof GatewayHttpError && error.status === 404) {
        putEvery({ gatewayId: id, rows: [], more: false, unreadable: 0, legacy: true, loaded: true });
      }
      if (gatewayIdRef.current === id && everyGeneration.current === generation) everyPaging.current = false;
      return false;
    }
    if (gatewayIdRef.current !== id || everyGeneration.current !== generation) return false;
    everyPaging.current = false;
    if (!mounted.current) return false;
    const current = everyRef.current;
    if (current.gatewayId !== id || current.legacy) return false;
    const seen = new Set(current.rows.map((row) => row.id));
    const added = page.results.filter((row) => !seen.has(row.id));
    putEvery({
      ...current,
      rows: [...current.rows, ...added],
      more: page.more && added.length > 0,
      unreadable: Math.max(current.unreadable, page.unreadable),
      loaded: true,
    });
    return added.length > 0;
  }, [putEvery]);

  const askHeadlines = useCallback((keys: readonly string[], on: boolean) => after(async () => {
    requireReachable();
    return live.current.client.askHeadlines(keys, on);
  }), [after, requireReachable]);

  const value = useMemo<RoutinesValue>(() => {
    const shown = boardForGateway(board, gatewayId, offline, connected);
    const shownEvery = every.gatewayId === gatewayId ? every : clearedEvery(gatewayId);
    const everyResult = shownEvery.legacy ? null : shownEvery.rows;
    const everyUnreadable = shownEvery.legacy ? 0 : shownEvery.unreadable;
    const movedIds = moved.gatewayId === gatewayId ? moved.ids : [];
    const notMoved = moved.gatewayId === gatewayId ? moved.notMoved : undefined;
    return {
      state: shown.state,
      ...(shown.error ? { error: shown.error } : {}),
      routines: shown.routines,
      running: shown.running,
      results: shown.results,
      unreadable: shown.unreadable + everyUnreadable,
      everyResult,
      resultsRead: shownEvery.loaded ? 'ready' : shownEvery.failed ? 'failed' : 'loading',
      moreResults,
      askHeadlines,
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
    every,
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
    moreResults,
    askHeadlines,
  ]);

  return <RoutinesContext.Provider value={value}>{children}</RoutinesContext.Provider>;
}
