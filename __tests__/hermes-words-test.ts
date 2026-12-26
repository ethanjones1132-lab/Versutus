import { stoppedLine } from '@/lib/alerts/hermes-words';
import { hermesForBot, parsePcNow } from '@/lib/alerts/alerts';

const down = { id: 'hermes', label: 'Hermes', state: 'down' as const, due: 0, wontStart: false };
test('a Bot with no backend named belongs to Hermes only when its runtime is Hermes', () => {
  const pc = parsePcNow({ hermes: [down], missed: [] });
  const bot = { id: 'default', displayName: 'Default', routable: true };
  expect(hermesForBot(pc, { ...bot, runtime: 'hermes' })).toEqual(down);
  expect(hermesForBot(pc, { ...bot, runtime: 'codex' })).toBeUndefined();
});
test('stoppedLine: today, last night, Dec 24 at 11:45 PM; 0, 1 and 2 routines', () => {
  const at = new Date(2026, 11, 26, 7).getTime();
  expect(stoppedLine({ ...down, since: new Date(2026, 11, 26, 6, 45).getTime() }, at)).toBe('6:45 AM today.');
  expect(stoppedLine({ ...down, since: new Date(2026, 11, 25, 23, 45).getTime(), due: 2 }, at)).toBe('11:45 last night. 2 routines have been due since.');
  expect(stoppedLine({ ...down, since: new Date(2026, 11, 24, 23, 45).getTime(), due: 1 }, at)).toBe('Dec 24 at 11:45 PM. One routine has been due since.');
});
