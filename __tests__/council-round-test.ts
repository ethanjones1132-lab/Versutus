import { createCouncil, isPending } from '@/lib/gateway/council-round';
import { deviceScope } from '@/lib/tools/device-scope';
jest.mock('@/lib/storage/key-value', () => ({keyValueStorage:{}}));

const bots = ['A','B','C'].map(botId => ({botId,label:'Bot '+botId}));
function setup() {
  const rows = new Map<string,string>();
  const storage = { getItem: async (key:string) => rows.get(key) ?? null, setItem: async (key:string,value:string) => {rows.set(key,value);} };
  const calls: {path:string; body:any}[] = [];
  const results: Record<string, string> = {};
  const fetch = async (path:string, init?:RequestInit) => {
    const body = init?.body && JSON.parse(String(init.body));
    calls.push({path,body});
    const turnId = path.split('/').pop()!;
    const answer = results[turnId];
    return {ok:true,status:200,json: async () => ({id:'s',turnId,status:answer === 'oops' ? 'failed' : answer === undefined ? 'running' : 'done', text:answer})} as Response;
  };
  const open = (scope = 'one') => createCouncil({scope,storage,fetch});
  return {open,results,calls,rows};
}
test('independent asks settle in pick order, silence and failure stay in their slots', async () => {
  const {open,results,calls} = setup();
  const c = open();
  await c.load();
  await Promise.all([c.startRound('Q',bots),c.startRound('Q',bots)]);
  const sent = calls.filter(c=>c.path.endsWith('completions'));
  expect(sent.map(c=>c.body.messages)).toEqual(bots.map(()=>[{role:'user',content:'Q'}]));
  expect(calls.some(c=>c.path.includes('bot-groups'))).toBe(false);
  const [a,b,d] = c.current()!.asks;
  results[b.turnId]='second';
  await c.checkRound();
  expect(c.current()!.asks.map(ask=>ask.state)).toEqual(['running','answered','running']);
  results[a.turnId]='';
  results[d.turnId]='oops';
  const restart = open();
  await restart.load();
  await restart.checkRound();
  expect(restart.current()!.asks.map(ask=>ask.state)).toEqual(['silent','answered','failed']);
  expect(await open('two').load()).toBeNull();
  await expect(restart.sumUp(bots[0])).rejects.toThrow();
});
test('summary sends named answers to default after two replies, stop only cancels outstanding work', async () => {
  const {open,results,calls} = setup();
  const c = open();
  await c.load();
  for (const bad of [bots.slice(1,2),[...bots,bots[0]]]) await expect(c.startRound('Q',bad)).rejects.toThrow();
  await c.startRound('Q',bots);
  for (const ask of c.current()!.asks.slice(0,2)) results[ask.turnId]='answer '+ask.botId;
  await c.checkRound();
  await c.stopRound();
  expect(calls.filter(x=>x.path.endsWith('/cancel'))).toHaveLength(1);
  expect(c.current()!.asks.some(isPending)).toBe(false);
  await c.sumUp(bots[2]);
  const body = calls.filter(c=>c.path.endsWith('completions')).pop()!.body;
  expect(body.bot).toBe('C');
  expect(body.messages[0].content).toMatch(/Q.*Bot A.*answer A.*Bot B.*answer B/s);
});
test('corrupt state is never overwritten and credentials own separate stores', async () => {
  const {open,rows} = setup();
  rows.set('versutus:council-round:one','{');
  const c = open();
  await expect(c.load()).rejects.toThrow();
  await expect(c.startRound('Q',bots)).rejects.toThrow();
  expect(rows.get('versutus:council-round:one')).toBe('{');
  expect(deviceScope({id:'a',token:'first'})).not.toBe(deviceScope({id:'a',token:'second'}));
});
