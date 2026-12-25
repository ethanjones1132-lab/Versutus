/** What a chat turn puts on the wire for effort, and keeps when a plan is out. */
import { ManifestClient } from '@/lib/gateway/manifest-client';
import { installStreamingFetch, resetStreamingFetchForTests } from '@/lib/net/streaming-fetch';
import type { GatewayIdentity } from '@/lib/portal/identify';
import type { GatewayProfile } from '@/lib/gateway/types';
import { quotaOfError } from '@/lib/usage/quota';

const profile: GatewayProfile = {
  id: 'gate', name: 'Gate', url: 'http://gate.test:8760', kind: 'custom', token: 'k', createdAt: 0,
};
const identity: GatewayIdentity = {
  kind: 'custom', kindLabel: 'Gate', auth: { schemes: ['bearer'], requiresToken: true },
  manifest: { endpoints: { chat: '/v1/chat/completions' } },
} as unknown as GatewayIdentity;

afterEach(() => resetStreamingFetchForTests());

const stream = (frames: unknown[]) => {
  const bodies: Record<string, unknown>[] = [];
  installStreamingFetch((async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body));
    const body = new ReadableStream({
      start(controller) {
        const encoder = new TextEncoder();
        for (const frame of frames) controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\n\n`));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    });
    return { ok: true, status: 200, body } as Response;
  }) as unknown as typeof globalThis.fetch);
  return bodies;
};

const send = (options: { model: string; effort?: string }) =>
  new ManifestClient(profile, identity, {}).streamChat([{ role: 'user', content: 'Hi' }], () => undefined, options);

test('effort is in the request only when it is given', async () => {
  const bodies = stream([{ choices: [{ delta: { content: 'ok' } }] }]);
  await send({ model: 'm', effort: 'high' });
  await send({ model: 'm' });
  expect(bodies[0]?.effort).toBe('high');
  expect(bodies[1]).not.toHaveProperty('effort');
});

test('a turn that ends out of plan throws with the plan and the refill time', async () => {
  stream([{ error: { message: 'spent', code: 'backend_quota', planId: 'claude', resetsAt: '2026-12-26T14:00:00Z' } }]);
  const error = await send({ model: 'm' }).catch((caught: unknown) => caught);
  expect(quotaOfError(error)).toEqual({ planId: 'claude', resetsAt: '2026-12-26T14:00:00.000Z' });
});
