import { createAlertClient, parseAlertSettings } from '@/lib/alerts/alerts';
import { parseBrief } from '@/lib/brief/brief';
import { routeForTap } from '@/lib/notifications/tap-route';

const wire = {
  at: 1_000_000,
  since: 500_000,
  waiting: [
    { kind: 'approval', id: 'a1', title: 'Run a command', botId: 'codex' },
    { kind: 'question', id: 'q1', title: 'Which branch?', sessionId: 's1' },
    { kind: 'hermes', id: 'h', title: 'Hermes is not answering' },
    { kind: 'missed', routine: 'backend:h:j', title: 'Digest', due: 900_000 },
    { kind: 'missed', title: 'No routine to open', due: 1 },
    { kind: 'sparkle', id: 'x', title: 'From a newer Gate' },
    null,
  ],
  overnight: {
    results: [{ id: 'r1', routine: 'gate:w', name: 'Nightly', startedAt: 600_000, end: 'finished', headline: 'All good' }, { id: 'broken' }],
    total: 4, failed: 1, unreadable: false,
  },
  today: [{ routine: 'gate:w', name: 'Nightly', at: 2_000_000 }, { routine: 'gate:x', name: 'No time' }],
  notes: ['Questions couldn’t be read.', 7],
};

test('a brief keeps what it can read and drops what it cannot', () => {
  const brief = parseBrief(wire);
  expect(brief.waiting.map((entry) => entry.kind)).toEqual(['approval', 'question', 'hermes', 'missed']);
  expect(brief.overnight.results.map((row) => row.id)).toEqual(['r1']);
  // The Gate's own count, which may be more than the rows it sent.
  expect([brief.overnight.total, brief.overnight.failed]).toEqual([4, 1]);
  expect(brief.today).toEqual([{ routine: 'gate:w', name: 'Nightly', at: 2_000_000 }]);
  expect(brief.notes).toEqual(['Questions couldn’t be read.']);
});

test('an answer that is not a brief is an error, not an empty morning', () => {
  for (const value of [null, {}, { waiting: [], today: [] }, { ...wire, overnight: {} }]) {
    expect(() => parseBrief(value)).toThrow('The brief on this PC could not be read.');
  }
});

test('the client asks in the phone’s time zone and saves the choice', async () => {
  const request = jest.fn().mockResolvedValue(wire);
  const client = createAlertClient({ request }, 'phone 1');
  await client.readBrief('America/Chicago');
  expect(request).toHaveBeenLastCalledWith('GET', '/v1/brief?deviceId=phone%201&tz=America%2FChicago');
  await createAlertClient({ request }).readBrief('');
  expect(request).toHaveBeenLastCalledWith('GET', '/v1/brief');
  request.mockResolvedValue({ brief: { on: true, at: 390 } });
  expect((await client.saveBrief({ on: true, at: 390 })).brief).toEqual({ on: true, at: 390 });
  expect(request).toHaveBeenLastCalledWith('PUT', '/v1/alerts/brief?deviceId=phone%201', { on: true, at: 390 });
});

test('only a Gate that can write a brief gives the settings one', () => {
  expect('brief' in parseAlertSettings({ hermes: true })).toBe(false);
  expect('brief' in parseAlertSettings({ brief: { on: true, at: 2000 } })).toBe(false);
  expect(parseAlertSettings({ brief: { on: false, at: 420 } }).brief).toEqual({ on: false, at: 420 });
});

test('the brief’s notice opens the brief on the PC that sent it', () => {
  expect(routeForTap({ kind: 'brief', gatewayKey: 'pc-a' })).toEqual({ kind: 'brief', gatewayKey: 'pc-a' });
});
