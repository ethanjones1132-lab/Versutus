import { useCallback, useEffect, useRef, useState } from 'react';

import { useGateway } from '@/context/gateway-provider';
import type { CronRun } from '@/lib/gateway/cron';
import { parseRoutineName } from '@/lib/gateway/routine-name';
import { backendScope, type RoutineItem } from '@/lib/routines/routine-list';

/** What the shared list leaves out of a routine a Bot keeps itself. */
export type BackendRoutine = {
  key: string;
  phase: 'loading' | 'ready' | 'failed';
  prompt?: string;
  /** The owner's tag in the name the Bot keeps. Put back on save. */
  taggedBotId?: string | null;
  runs: CronRun[];
};

const WATCH_MS = 5_000;
/** A Bot takes a run up when it next looks, so one just asked for is watched for a while. */
const ASKED_MS = 150_000;

/**
 * A routine that lives on the Bot: its words and what it has done. The list
 * has neither. Read while its page is in front, and again while it runs.
 */
export function useBackendRoutine(item: RoutineItem | undefined, active: boolean) {
  const { cron, activeGateway } = useGateway();
  const gatewayId = activeGateway?.id;
  const wanted = item?.source === 'backend' ? item : undefined;
  const key = wanted ? `${gatewayId ?? ''}:${wanted.key}` : '';
  const [held, setHeld] = useState<BackendRoutine>({ key: '', phase: 'loading', runs: [] });
  const [askedUntil, setAskedUntil] = useState(0);
  const readSequence = useRef(0);
  const latest = useRef({ wanted, cron, key, gatewayId });
  useEffect(() => {
    latest.current = { wanted, cron, key, gatewayId };
  });

  const read = useCallback(async () => {
    const { wanted: row, cron: jobs, key: askedKey } = latest.current;
    if (!row) return;
    const seq = ++readSequence.current;
    const scope = backendScope(row);
    const [listed, runs] = await Promise.all([
      jobs.list(scope).catch(() => null),
      jobs.runs(row.id, scope).catch(() => null),
    ]);
    if (latest.current.key !== askedKey || seq !== readSequence.current) return;
    const job = listed?.find((candidate) => candidate.id === row.id);
    setHeld((prev) => {
      const same = prev.key === askedKey ? prev : undefined;
      const prompt = typeof job?.prompt === 'string' ? job.prompt : same?.prompt;
      return {
        key: askedKey,
        phase: prompt === undefined ? 'failed' : 'ready',
        ...(prompt === undefined ? {} : { prompt }),
        taggedBotId: job ? (parseRoutineName(job.name ?? '').botId ?? null) : same?.taggedBotId,
        runs: runs ?? same?.runs ?? [],
      };
    });
  }, []);

  useEffect(() => {
    if (!active || !key) return undefined;
    const timer = setTimeout(() => void read(), 0);
    return () => { clearTimeout(timer); readSequence.current += 1; };
  }, [active, key, read]);

  const detail: BackendRoutine = held.key === key ? held : { key, phase: 'loading', runs: [] };
  const going = detail.runs.some((run) => run.status === 'running');
  useEffect(() => {
    if (!active || !key || (!going && !askedUntil)) return undefined;
    const timer = setInterval(() => {
      if (!going && Date.now() > askedUntil) setAskedUntil(0);
      else void read();
    }, WATCH_MS);
    return () => clearInterval(timer);
  }, [active, askedUntil, going, key, read]);

  const watch = useCallback(() => {
    setAskedUntil(Date.now() + ASKED_MS);
    void read();
  }, [read]);

  return { detail, read, watch };
}
