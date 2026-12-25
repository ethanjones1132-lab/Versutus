import {
  createContext,
  useContext,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useCallback,
  type ReactNode,
} from 'react';
import { useGateway } from './gateway-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { listWorkspaceRoots } from '@/lib/files/client';
import { createTurnId } from '@/lib/gateway/client';
import { startAsk, readAsk, canAskBots, cancelAsk, AskUnconfirmed } from '@/lib/gateway/ask-bot';
import { useToolButtons, updateToolButtons } from '@/lib/tools/button-store';
import { createButtonRuns } from '@/lib/tools/button-runs';
import { type ToolButton, type ButtonResult, editButton, moveButton, unsettled } from '@/lib/tools/buttons';
import {
  CommandError,
  commandResult,
  startCommand,
  stopCommand,
  readCommand,
  readFolders,
  saveFolders,
} from '@/lib/tools/commands-client';
import type { RunFolder } from '@/lib/terminal/typed-command';
import { useDeviceScope } from '@/lib/tools/use-device-scope';
import { useWorkflows } from '@/hooks/use-workflows';
import { needsInput } from '@/lib/tools/pending-input';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { workflowStorage } from '@/lib/gateway/workflows';
import { createAutomationClient, transportFromFetch } from '@/lib/routines/automation-client';
import { phoneRunInProgress, runButtonView, runWorkflowOnGate, workflowRunTarget } from '@/lib/routines/workflow-import';

const clock = () => Date.now();
const failed = (line: string): ButtonResultPatch => ({ state: 'failed', finishedAt: Date.now(), line });
type ButtonResultPatch = Partial<ButtonResult> & Pick<ButtonResult, 'state'>;
const message = (e: unknown) => (e instanceof Error ? e.message : 'The PC did not answer.');
const toFolder = (f: { id: string; name: string; path: string }) => ({
  environmentId: 'folder:' + f.id,
  label: f.name,
  path: f.path,
  root: 0,
});

// The engine lives for the whole device session. Its async callbacks need
// the committed snapshot even after a reconnect or a switch to another PC.
function useSnapshotReader<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return useCallback(() => ref.current, []);
}

function useToolState() {
  const gateway = useGateway();
  const { activeGateway, status, activeManifest, gatewayFetch } = gateway;
  const id = useDeviceScope();
  const storage = useToolButtons(id);
  const workflows = useWorkflows();
  const connected = !!id && status === 'connected';
  const foreground = useAppForeground();
  const canRunCommands = !!activeManifest?.endpoints?.commandRuns;
  const canAsk = canAskBots(activeManifest);
  const supportsFolders = !!activeManifest?.endpoints?.folders;
  const offline = 'Can’t reach ' + gatewayName(activeGateway, 'this PC');
  const [view, setView] = useState({ focused: false, output: false });
  const [info, setInfo] = useState<{ scope?: string; armedId?: string; error?: string }>({});
  const [locations, setLocations] = useState<{ scope?: string; folders: RunFolder[]; error?: string }>({
    folders: [],
  });
  const folders = useMemo(() => (locations.scope === id ? locations.folders : []), [locations, id]);
  const readState = useSnapshotReader({
    gateway,
    workflows,
    storage,
    connected,
    offline,
    canRunCommands,
    canAsk,
    id,
  });
  const saveList = useCallback(
    (change: (list: ToolButton[]) => ToolButton[]) =>
      id ? updateToolButtons(id, change) : Promise.resolve(false),
    [id],
  );
  const error = useCallback(
    (reason?: string) => setInfo((old) => ({ ...old, scope: id, error: reason })),
    [id],
  );

  const engine = useMemo(() => {
    function blocked(b: ToolButton) {
      const state = readState();
      if (state.id !== id || !state.connected) return state.offline;
      if (state.storage.unreadable || !state.storage.ready) return 'Buttons can’t be read on this phone.';
      const automations = Boolean(state.gateway.activeManifest?.endpoints?.automations);
      const allowed = b.kind === 'command'
        ? state.canRunCommands
        : b.kind === 'workflow'
          ? state.canAsk || automations
          : state.canAsk;
      if (!allowed) return 'Update the Gate to run this button.';
    }
    return createButtonRuns({
      makeId: createTurnId,
      now: Date.now,
      buttons: () => (readState().id === id ? readState().storage.buttons : []),
      save: saveList,
      blocked,
      error,
      changed: (armedId) => setInfo({ scope: id, armedId }),
      async start(b, runId, input): Promise<ButtonResultPatch> {
        const { gateway: g, workflows: w } = readState();
        try {
          if (b.kind === 'command') {
            const run = await startCommand(gatewayFetch, {
              runId,
              name: b.name,
              location: b.location,
              command: b.command,
            });
            return commandResult(run, b.showLastLine);
          }
          if (b.kind === 'bot') {
            const ask = await startAsk(gatewayFetch, {
              turnId: runId,
              botId: b.botId,
              title: b.name,
              text: b.prompt,
              freshSessions: g.activeManifest?.capabilities?.freshSessions,
            });
            if (ask.outcome?.state === 'answered')
              return {
                state: 'done',
                finishedAt: ask.outcome.finishedAt ?? clock(),
                sessionId: ask.sessionId,
              };
            if (ask.outcome?.state === 'failed')
              return {
                state: ask.outcome.cancelled ? 'stopped' : 'failed',
                finishedAt: ask.outcome.finishedAt ?? clock(),
                line: ask.outcome.error ?? 'The Bot couldn’t finish.',
                sessionId: ask.sessionId,
              };
            return { state: 'running', sessionId: ask.sessionId };
          }
          const workflow = w.workflows.find((item) => item.id === b.workflowId);
          if (!workflow) throw new Error('Workflow not found');
          const onPhone = workflowRunTarget({
            automations: Boolean(g.activeManifest?.endpoints?.automations),
            phoneRunInProgress: phoneRunInProgress(w.runs, workflow.id),
          }) === 'phone';
          if (onPhone) {
            await w.start(b.workflowId, input, runId);
            return { state: 'running' };
          }
          const gatewayId = g.activeGateway?.id;
          if (!gatewayId) throw new Error('Gateway not connected');
          const client = createAutomationClient(transportFromFetch(g.gatewayFetch));
          const started = await runWorkflowOnGate({
            workflow,
            text: input,
            client,
            store: workflowStorage,
            gatewayId,
            follow: false,
          });
          const step = started.run.steps.length > 0
            ? { at: Math.min(started.run.steps.length, started.run.at + 1), of: started.run.steps.length }
            : undefined;
          return { state: 'running', gateRunId: started.run.id, ...(step ? { step } : {}) };
        } catch (e) {
          if (e instanceof AskUnconfirmed) return { state: 'unknown', sessionId: e.sessionId };
          if (b.kind === 'command' && (!(e instanceof CommandError) || e.status >= 500)) throw e;
          return failed(message(e));
        }
      },
      async read(b, runId): Promise<ButtonResultPatch> {
        if (readState().id !== id || !readState().connected) throw Error('Offline');
        if (b.kind === 'command') {
          // Status polling needs no output; the open sheet owns the byte cursor.
          try {
            return commandResult(
              (await readCommand(gatewayFetch, runId, Number.MAX_SAFE_INTEGER)).run,
              b.showLastLine,
            );
          } catch (e) {
            if (e instanceof CommandError && e.status === 404) return failed('It didn’t start');
            throw e;
          }
        }
        if (b.kind === 'workflow') {
          const gateRunId = b.last?.gateRunId;
          if (gateRunId) {
            const client = createAutomationClient(transportFromFetch(readState().gateway.gatewayFetch));
            const run = await client.readRun(gateRunId);
            const view = runButtonView(run);
            return {
              state: view.state,
              ...(view.line ? { line: view.line } : {}),
              ...(view.step ? { step: view.step } : {}),
              gateRunId,
              ...(view.finished ? { finishedAt: clock() } : {}),
            };
          }
          const w = readState().workflows;
          const run = w.runs.find((item) => item.runId === runId);
          if (!run)
            return w.ready
              ? { state: 'unknown', finishedAt: clock(), line: 'No saved run for this button.' }
              : { state: 'unknown' };
          const waiting = needsInput(readState().gateway, run.turns[run.at]);
          const state =
            run.status === 'stopping'
              ? 'running'
              : run.status === 'running' || run.status === 'waiting'
                ? waiting
                  ? 'waiting'
                  : run.status === 'waiting'
                    ? 'unknown'
                    : 'running'
                : run.status;
          return {
            state,
            step: { at: Math.min(run.steps.length, run.at + 1), of: run.steps.length },
            line: run.error,
            finishedAt:
              state === 'done' || state === 'failed' || state === 'stopped' || run.status === 'unknown'
                ? (run.stepEndedAt ?? clock())
                : undefined,
          };
        }
        const answer = await readAsk(gatewayFetch, runId);
        if (answer.state === 'gone') return failed('It didn’t start');
        const sessionId = answer.sessionId ?? b.last?.sessionId;
        if (answer.cancelled)
          return { state: 'stopped', finishedAt: answer.finishedAt ?? clock(), line: 'Stopped', sessionId };
        if (answer.state === 'failed')
          return { ...failed(answer.error ?? 'The Bot couldn’t finish.'), sessionId };
        if (answer.state === 'answered')
          return { state: 'done', finishedAt: answer.finishedAt ?? clock(), sessionId };
        const waiting = needsInput(readState().gateway, { turnId: runId, sessionId });
        return { state: waiting ? 'waiting' : 'running', sessionId };
      },
      async stop(b, runId) {
        if (readState().id !== id || !readState().connected) throw Error('Offline');
        if (b.kind === 'command') await stopCommand(gatewayFetch, runId);
        else if (b.kind === 'bot') await cancelAsk(gatewayFetch, runId);
        else if (b.last?.gateRunId) {
          const client = createAutomationClient(transportFromFetch(readState().gateway.gatewayFetch));
          await client.stopRun(b.last.gateRunId);
        } else await readState().workflows.stop(runId);
      },
    });
  }, [id, saveList, gatewayFetch, error, readState]);
  useEffect(() => () => engine.dispose(), [engine]);
  const running = storage.buttons.some((b) => unsettled(b.last));
  useEffect(() => {
    if (!foreground || !connected || !storage.ready || !running) return;
    void engine.check();
    if (!view.focused) return;
    const timer = setInterval(() => void engine.check(), view.output ? 1000 : 3000);
    return () => clearInterval(timer);
  }, [connected, foreground, storage.ready, engine, view, running]);

  useEffect(() => {
    if (!connected || !foreground || !view.focused) return;
    let valid = true;
    void Promise.allSettled([
      supportsFolders ? readFolders(gatewayFetch) : Promise.resolve([]),
      listWorkspaceRoots(gatewayFetch),
    ]).then(([mine, roots]) => {
      if (!valid) return;
      const folders = mine.status === 'fulfilled' ? mine.value.map(toFolder) : [];
      if (roots.status === 'fulfilled')
        for (const env of roots.value)
          for (const root of env.roots)
            folders.push({
              environmentId: env.environmentId,
              root: root.index,
              path: root.path,
              label: root.name || env.label,
            });
      setLocations({
        scope: id,
        folders,
        error:
          mine.status === 'rejected'
            ? message(mine.reason)
            : roots.status === 'rejected'
              ? message(roots.reason)
              : undefined,
      });
    });
    return () => {
      valid = false;
    };
  }, [view.focused, connected, foreground, gatewayFetch, id, supportsFolders]);
  const mine = folders.filter((f) => f.environmentId.startsWith('folder:'));
  async function changeFolders(path: string, remove = false) {
    if (!connected) throw Error(offline);
    if (locations.scope !== id || locations.error)
      throw Error(locations.error || 'Wait for your folders to load.');
    const paths = mine.map((item) => item.path);
    const result = (
      await saveFolders(gatewayFetch, remove ? paths.filter((p) => p !== path) : [...paths, path])
    ).map(toFolder);
    if (readState().id === id)
      setLocations({
        scope: id,
        folders: [...result, ...folders.filter((f) => !f.environmentId.startsWith('folder:'))],
      });
    return (
      result.find((f) => f.path.toLowerCase() === path.toLowerCase()) ??
      result.find((f) => !paths.includes(f.path))
    );
  }
  return {
    ...storage,
    scope: id,
    connected,
    offline,
    workflows,
    canAsk,
    canRunCommands,
    folders,
    mine,
    supportsFolders,
    folderError: locations.scope === id ? locations.error : undefined,
    changeFolders,
    setView,
    error,
    warning: info.scope === id ? info.error : undefined,
    armedId: info.scope === id ? info.armedId : undefined,
    ...engine,
    save: (button: ToolButton) =>
      saveList((list) =>
        list.some((b) => b.id === button.id)
          ? list.map((b) => (b.id === button.id ? editButton(b, button) : b))
          : [...list, button],
      ),
    remove: (key: string) =>
      saveList((list) => {
        if (list.some((b) => b.id === key && unsettled(b.last))) throw new Error('Stop this run first.');
        return list.filter((b) => b.id !== key);
      }),
    move: (key: string, by: number) => saveList((list) => moveButton(list, key, by)),
  };
}
const Context = createContext<ReturnType<typeof useToolState> | null>(null);
export function ToolsProvider({ children }: { children: ReactNode }) {
  const value = useToolState();
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useTools() {
  const value = useContext(Context);
  if (!value) throw Error('Tools needs its provider');
  return value;
}
