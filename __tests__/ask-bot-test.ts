import { cancelAsk, canAskBots, readAsk, startAsk } from '@/lib/gateway/ask-bot';

const request = { turnId: 'turn', botId: 'bot', title: 'Question', text: 'What?' };
const reply = (value: unknown, status = 200) => ({ ok: status === 200, status, json: async () => value, text: async () => JSON.stringify(value) });
test('the send uses its own Bot and session, omits model and detaches without cancelling', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(reply({ id: 'session' })).mockResolvedValue(reply({}));
  expect(await startAsk(fetch, request)).toEqual({ turnId: 'turn', sessionId: 'session' });
  expect(fetch).toHaveBeenCalledTimes(2);
  const [path, init] = fetch.mock.calls[1];
  expect(path).toBe('/v1/chat/completions');
  expect(init.headers['X-Versutus-Turn-Id']).toBe('turn');
  expect(JSON.parse(init.body)).toEqual({ bot: 'bot', sessionId: 'session', stream: true, messages: [{ role: 'user', content: 'What?' }] });
  expect(init.signal.aborted).toBe(true);
  await cancelAsk(fetch, 'turn');
  expect(fetch.mock.calls[2][0]).toBe('/v1/chat/cancel');
});
test('a lost acceptance is read, never resent', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(reply({ id: 's' })).mockRejectedValueOnce(Error('lost')).mockResolvedValue(reply({ turnId: 'turn', status: 'running', sessionId: 's' }));
  expect(await startAsk(fetch, request)).toEqual({ turnId: 'turn', sessionId: 's', outcome: { state: 'running', sessionId: 's' } });
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/v1/sessions','/v1/chat/completions','/v1/turns/turn']);
});
test('a lost acceptance returns a turn that already settled', async () => {
  const fetch = jest.fn()
    .mockResolvedValueOnce(reply({ id: 's' }))
    .mockRejectedValueOnce(Error('lost'))
    .mockResolvedValue(reply({ turnId: 'turn', status: 'done', text: '37', finishedAt: 123 }));
  expect(await startAsk(fetch, request)).toMatchObject({
    turnId: 'turn', sessionId: 's', outcome: { state: 'answered', text: '37', finishedAt: 123 },
  });
});
test('a title already in use gets a time added once', async () => {
  const fetch = jest.fn().mockResolvedValue(reply({ error: { message: 'Title already in use' } }, 409));
  await expect(startAsk(fetch, request)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetch.mock.calls[1][1].body).title).toMatch(/^Question.*\d/);
});
test.each(['failed','interrupted','cancelled'])('%s is explained', async status => {
  expect(await readAsk(jest.fn().mockResolvedValue(reply({turnId:'turn',status})), 'turn')).toMatchObject({ state: 'failed', error: expect.any(String) });
});
test('empty answers and missing turns are distinct', async () => {
  const fetch = jest.fn().mockResolvedValueOnce(reply({turnId:'turn',status:'done',text:'',finishedAt:123})).mockResolvedValue(reply({},404));
  expect(await readAsk(fetch,'turn')).toMatchObject({state:'answered',text:'',finishedAt:123});
  expect(await readAsk(fetch,'turn')).toEqual({state:'gone'});
  expect(canAskBots({endpoints:{bots:'b',sessions:'s',turns:'t'}})).toBe(true);
  expect(canAskBots({endpoints:{bots:'b',sessions:'s'}})).toBe(false);
});
test('only a turn someone stopped is marked as cancelled', async () => {
  const read = (status: string) => readAsk(jest.fn().mockResolvedValue(reply({ turnId: 'turn', status })), 'turn');
  expect((await read('cancelled')).cancelled).toBe(true);
  expect((await read('failed')).cancelled).toBeUndefined();
  expect((await read('interrupted')).cancelled).toBeUndefined();
});
