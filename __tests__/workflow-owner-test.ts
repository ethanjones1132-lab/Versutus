import { createWorkflowOwner } from '@/lib/tools/workflow-owner';
import { openDefinitions } from '@/lib/tools/workflow-run-store';
import { saveWorkflows, workflowStorage, workflowsStorageKey } from '@/lib/gateway/workflows';
import { needsInput } from '@/lib/tools/pending-input';
import { keyValueStorage } from '@/lib/storage/key-value';

jest.mock('@/lib/storage/key-value', () => {
  const values = new Map<string, string>();
  return {
    keyValueStorage: {
      getItem: async (key: string) => values.get(key) ?? null,
      setItem: async (key: string, value: string) => {
        values.set(key, value);
      },
      removeItem: async (key: string) => {
        values.delete(key);
      },
    },
  };
});

const workflow = {
  id: 'write',
  name: 'Draft',
  steps: [
    { id: 'one', botId: 'writer', prompt: 'Draft {{input}}' },
    { id: 'two', botId: 'editor', prompt: 'Revise' },
  ],
};
const reply = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

test('an old workflow follows its first credential; the next credential cannot see its steps or results', async () => {
  await saveWorkflows('home', [workflow]);
  const fetch = jest
    .fn()
    .mockResolvedValueOnce(reply({ id: 'chat' }))
    .mockResolvedValueOnce(reply({}));
  const open = (scope: string) =>
    createWorkflowOwner({ gatewayId: 'home', scope, fetch, listBots: async () => [] });
  const owner = open('home:one');
  owner.connect(true, true);
  await owner.load();
  expect(owner.snapshot().workflows).toEqual([workflow]);
  await owner.start('write', 'notes', 'tap');
  owner.connect(false, false);
  const next = open('home:two');
  await next.load();
  expect(next.snapshot()).toMatchObject({ ready: true, workflows: [], runs: [] });
  await owner.check();
  expect(fetch).toHaveBeenCalledTimes(2);
  const original = open('home:one');
  await original.load();
  expect(original.snapshot().runs[0]).toMatchObject({ runId: 'tap', input: 'notes' });
});

test('an interrupted migration cannot give the old workflow to a second credential', async () => {
  await saveWorkflows('interrupted', [workflow]);
  const remove = jest.spyOn(workflowStorage, 'removeItem').mockRejectedValueOnce(Error('interrupted'));
  try {
    await expect(openDefinitions('interrupted:one', 'interrupted')).rejects.toThrow();
    expect(await openDefinitions('interrupted:two', 'interrupted')).toEqual([]);
    expect(await openDefinitions('interrupted:one', 'interrupted')).toEqual([workflow]);
    expect(await workflowStorage.getItem(workflowsStorageKey('interrupted'))).toBeNull();
  } finally {
    remove.mockRestore();
  }
});

test('the chat caller receives both answers, and Tools records one completed run', async () => {
  const fetch = jest.fn(async (path: string) => {
    if (path === '/v1/sessions') return reply({ id: 'session' });
    if (path === '/v1/chat/completions') return reply({});
    return reply({ turnId: path.split('/').pop(), status: 'done', text: 'answer', finishedAt: Date.now() });
  });
  const owner = createWorkflowOwner({
    scope: 'chat:one',
    gatewayId: 'chat',
    fetch: fetch as unknown as typeof globalThis.fetch,
    listBots: async () => [],
  });
  await owner.load();
  owner.connect(true, true);
  await owner.save(workflow);
  const chat = owner.chat(workflow, 'notes', new AbortController().signal);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await owner.check();
  await owner.check();
  await expect(chat).resolves.toBe('Step 1: answer\n\nStep 2: answer');
  expect(owner.snapshot().workflows[0].runCount).toBe(1);
  expect(owner.snapshot().runs[0].status).toBe('done');
});

test('an unreadable history blocks writes and dispatch', async () => {
  const fetch = jest.fn();
  const owner = createWorkflowOwner({ scope: 'bad:one', gatewayId: 'bad', fetch, listBots: async () => [] });
  await workflowStorage.setItem('versutus:workflow-runs:bad:one', '{');
  await owner.load();
  owner.connect(true, true);
  await expect(owner.save(workflow)).rejects.toThrow();
  await expect(owner.start('write', 'input')).rejects.toThrow();
  expect(await workflowStorage.getItem(workflowsStorageKey('bad:one'))).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

test('waiting belongs to the matching question or approval only', () => {
  const turn = { turnId: 'turn', sessionId: 'session' };
  expect(needsInput({ pendingApprovals: [{ approvalId: 'a', runId: 'other', cls: 'read' }] }, turn)).toBe(
    false,
  );
  expect(needsInput({ pendingApprovals: [{ approvalId: 'a', runId: 'turn', cls: 'read' }] }, turn)).toBe(
    true,
  );
  expect(
    needsInput(
      { pendingQuestions: [{ questionId: 'q', sessionId: 'session', title: 'Choose', prompts: [] }] },
      turn,
    ),
  ).toBe(true);
});

test('a failed run save is reported and does not stop later starts, checks or stops', async () => {
  const fetch = jest.fn(async (path: string) => {
    if (path === '/v1/sessions') return reply({ id: 'session' });
    if (path === '/v1/chat/completions') return reply({});
    return reply({ turnId: path.split('/').pop(), status: 'running' });
  });
  const owner = createWorkflowOwner({
    scope: 'full:one',
    gatewayId: 'full',
    fetch: fetch as unknown as typeof globalThis.fetch,
    listBots: async () => [],
  });
  await owner.load();
  owner.connect(true, true);
  await owner.save(workflow);
  const write = jest.spyOn(keyValueStorage, 'setItem').mockRejectedValueOnce(Error('disk full'));
  await expect(owner.start('write', 'notes', 'one')).rejects.toThrow('disk full');
  write.mockRestore();
  expect(owner.snapshot()).toMatchObject({ ready: true, error: 'Could not save workflow progress.', runs: [] });
  expect(fetch).not.toHaveBeenCalled();
  await owner.start('write', 'notes', 'two');
  expect(owner.snapshot().error).toBeUndefined();
  expect(owner.snapshot().runs.map((r) => r.runId)).toEqual(['two']);
  await expect(owner.check()).resolves.toBeUndefined();
  await owner.stop('two');
  expect(owner.snapshot().runs[0].status).not.toBe('running');
});

test('a chat does not wait for a run whose progress can no longer be saved', async () => {
  const fetch = jest.fn(async (path: string) => {
    if (path === '/v1/sessions') return reply({ id: 'session' });
    if (path === '/v1/chat/completions') return reply({});
    return reply({ turnId: path.split('/').pop(), status: 'done', text: 'answer', finishedAt: Date.now() });
  });
  const owner = createWorkflowOwner({
    scope: 'stuck:one',
    gatewayId: 'stuck',
    fetch: fetch as unknown as typeof globalThis.fetch,
    listBots: async () => [],
  });
  await owner.load();
  owner.connect(true, true);
  await owner.save(workflow);
  const chat = owner.chat(workflow, 'notes', new AbortController().signal);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const write = jest.spyOn(keyValueStorage, 'setItem').mockRejectedValue(Error('disk full'));
  await owner.check().catch(() => {});
  await expect(chat).resolves.toContain('Check this run in Tools');
  write.mockRestore();
});
