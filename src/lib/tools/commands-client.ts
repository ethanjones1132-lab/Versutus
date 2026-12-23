import type { GateFetch } from '@/lib/gateway/ask-bot';
import type { RunLocation, ButtonResult } from './buttons';

export type Folder = { id: string; name: string; path: string };
export type CommandRun = {
  runId: string;
  name: string;
  status: 'running' | 'done' | 'failed' | 'stopped' | 'unknown';
  exitCode: number | null;
  reason?: string;
  startedAt: number;
  finishedAt: number | null;
  lastLine?: string;
};
export type Output = { run: CommandRun; output: string; next: number; dropped: boolean };
export class CommandError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
const runs = '/v1/commands/runs';
async function request<T>(fetchGate: GateFetch, path: string, method = 'GET', payload?: unknown): Promise<T> {
  const response = await fetchGate(path, {
    method,
    ...(payload ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
  });
  const body = await response.json();
  if (!response.ok)
    throw new CommandError(body?.error?.message || 'The PC refused the request.', response.status);
  return body;
}
export const readFolders = async (f: GateFetch) =>
  (await request<{ folders: Folder[] }>(f, '/v1/folders')).folders;
export const saveFolders = async (f: GateFetch, paths: string[]) =>
  (await request<{ folders: Folder[] }>(f, '/v1/folders', 'PUT', { paths })).folders;
export const listCommands = async (f: GateFetch) => (await request<{ runs: CommandRun[] }>(f, runs)).runs;
export const startCommand = async (
  f: GateFetch,
  payload: { runId: string; name: string; command: string; location: RunLocation },
) => (await request<{ run: CommandRun }>(f, runs, 'POST', payload)).run;
export const readCommand = (f: GateFetch, id: string, after = 0) =>
  request<Output>(f, runs + '/' + encodeURIComponent(id) + '?after=' + after);
export const stopCommand = (f: GateFetch, id: string) =>
  request<{ run: CommandRun }>(f, runs + '/' + encodeURIComponent(id) + '/stop', 'POST', {});
export function commandResult(run: CommandRun, showLine: boolean): ButtonResult {
  const { status, startedAt, runId, reason } = run;
  const state =
    status === 'done' ? (run.exitCode === 0 ? 'done' : 'failed') : status === 'stopped' ? 'failed' : status;
  const line =
    reason === 'stop_unconfirmed'
      ? 'Stop couldn’t be confirmed. This command may still be running.'
      : reason === 'too_long'
        ? 'Stopped after an hour'
        : reason === 'not_started'
          ? run.lastLine || 'It didn’t start'
          : status === 'stopped'
            ? 'Stopped'
            : showLine
              ? run.lastLine
              : undefined;
  return {
    state,
    startedAt,
    runId,
    finishedAt: run.finishedAt ?? (reason === 'gate_restart' ? Date.now() : undefined),
    line,
  };
}
