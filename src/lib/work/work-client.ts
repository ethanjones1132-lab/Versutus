/**
 * Gateway reads for PC work. An old Gate answers 404 on `/v1/work`; the caller
 * keeps today's list unchanged when that happens.
 */
import { parseWork, type Work } from '@/lib/work/work';

export type GateFetch = (method: 'GET' | 'POST', path: string, body?: unknown) => Promise<unknown>;

export async function readWork(fetchGate: GateFetch): Promise<Work> {
  return parseWork(await fetchGate('GET', '/v1/work'));
}
