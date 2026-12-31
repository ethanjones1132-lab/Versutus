import { startGateMediaOver, type GateLinkModule } from '@/lib/voice/gate-relay-link';
import { relayClientFor } from '@/lib/relay/registry';
import type { RelaySocketHandlers } from '@/lib/relay/connection';

jest.mock('@/lib/relay/registry', () => ({
  isRelayUrl: (url: string) => url.startsWith('https://') && url.includes('.relay.versutus.invalid'),
  relayClientFor: jest.fn(),
}));

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

type Batch = { frames: ({ text: string } | { data: string })[]; closed?: boolean; code?: number; reason?: string };

function harness() {
  const takes: ((batch: Batch) => void)[] = [];
  const native = {
    startGateMedia: jest.fn(async () => true),
    takeGateFrames: jest.fn(() => new Promise<Batch>((resolve) => takes.push(resolve))),
    gateLinkOpened: jest.fn(),
    gateLinkText: jest.fn(),
    gateLinkAudio: jest.fn(),
    gateLinkClosed: jest.fn(),
  };
  const socket = { send: jest.fn(), close: jest.fn() };
  let handlers: RelaySocketHandlers | null = null;
  const openSocket = jest.fn((_url: string, _headers: Record<string, string>, given: RelaySocketHandlers) => {
    handlers = given;
    return socket;
  });
  jest.mocked(relayClientFor).mockResolvedValue({ openSocket } as never);
  return { native, module: native as unknown as GateLinkModule, takes, socket, openSocket, gate: () => handlers! };
}

const OPTIONS = {
  url: 'wss://abc.relay.versutus.invalid/v1/voice/stream?protocol=2',
  token: 'device-token\r\n',
  voiceSessionId: 'call 1',
  startId: 'start-1',
};

beforeEach(() => jest.clearAllMocks());

describe('the call audio link through the relay', () => {
  it('leaves a direct Gate to the native socket', async () => {
    const { native, module } = harness();
    const direct = { ...OPTIONS, url: 'ws://100.64.0.1:8760/v1/voice/stream?protocol=2' };
    expect(await startGateMediaOver(module, direct)).toBe(true);
    expect(native.startGateMedia).toHaveBeenCalledWith(direct);
    expect(relayClientFor).not.toHaveBeenCalled();
    expect(native.takeGateFrames).not.toHaveBeenCalled();
  });

  it('starts the native audio without a socket and carries it over the relay', async () => {
    const { native, module, takes, socket, openSocket, gate } = harness();
    expect(await startGateMediaOver(module, OPTIONS)).toBe(true);

    const [[sent]] = native.startGateMedia.mock.calls as unknown as [[typeof OPTIONS & { linkId: string }]];
    expect(sent.linkId).toEqual(expect.any(String));
    expect(openSocket.mock.calls[0].slice(0, 2)).toEqual([
      'https://abc.relay.versutus.invalid/v1/voice/stream?protocol=2&voiceSessionId=call%201',
      { authorization: 'Bearer device-token' },
    ]);

    gate().onOpen();
    gate().onText('{"t":"ready"}');
    gate().onData('AQID');
    expect(native.gateLinkOpened).toHaveBeenCalledWith(sent.linkId);
    expect(native.gateLinkText).toHaveBeenCalledWith(sent.linkId, '{"t":"ready"}');
    expect(native.gateLinkAudio).toHaveBeenCalledWith(sent.linkId, 'AQID');

    takes[0]({ frames: [{ text: '{"t":"mute"}' }, { data: 'BAUG' }] });
    await flush();
    expect(socket.send.mock.calls).toEqual([[{ text: '{"t":"mute"}' }], [{ data: 'BAUG' }]]);

    takes[1]({ frames: [], closed: true, code: 1000, reason: 'call ended' });
    await flush();
    expect(socket.close).toHaveBeenCalledWith(1000, 'call ended');
    expect(native.takeGateFrames).toHaveBeenCalledTimes(2);
  });

  it('tells the native side when the link closes, and fails a start it cannot carry', async () => {
    const { native, module, gate } = harness();
    await startGateMediaOver(module, OPTIONS);
    gate().onClose(1006, 'your PC left the relay');
    expect(native.gateLinkClosed).toHaveBeenCalledWith(expect.any(String), 1006, 'your PC left the relay');

    jest.mocked(relayClientFor).mockResolvedValueOnce(null);
    expect(await startGateMediaOver(module, OPTIONS)).toBe(false);
    // A build without the bridge would open a socket to an address that does not exist.
    expect(await startGateMediaOver({ startGateMedia: native.startGateMedia } as unknown as GateLinkModule, OPTIONS)).toBe(false);
    expect(native.startGateMedia).toHaveBeenCalledTimes(1);
  });
});
