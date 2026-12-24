import {
  normalizeSessionIdInput,
  openSessionById,
  openSessionByIdFailureText,
} from '@/lib/gateway/session-open-by-id';

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(rel: string[]): string {
  return nodeFs.readFileSync([__dirname, '..', ...rel].join(SEP), 'utf8').replace(/\r\n/g, '\n');
}

function readSheet(): string {
  return readSource(['src', 'components', 'chat', 'thread-config-sheet.tsx']);
}

function readChatScreen(): string {
  return readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
}

// An operator holding an exact session id (from the spend glance,
// `/session usage`, or another device) can open that thread without paging
// the windowed `sessions.list`: the sheet reads `session.get` first and the
// existing row switch runs only after the read resolves.
describe('open session by exact id', () => {
  test('pasted ids are trimmed before the read', () => {
    expect(normalizeSessionIdInput('  ses_1\n')).toBe('ses_1');
  });

  test('an empty id fails without firing a request', async () => {
    const request = jest.fn(async () => ({}));
    const result = await openSessionById(request, '   ');
    expect(result).toEqual({ ok: false, error: 'Enter a chat id' });
    expect(request).not.toHaveBeenCalled();
  });

  test('the read goes out as session.get with the trimmed id', async () => {
    const request = jest.fn(async () => ({ id: 'ses_1' }));
    const result = await openSessionById(request, '  ses_1 ');
    expect(result).toEqual({ ok: true });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('session.get', { sessionId: 'ses_1' });
  });

  test('a rejected read stays put with the gateway message', async () => {
    const request = jest.fn(async () => {
      throw new Error('Session not found: ses_9');
    });
    const result = await openSessionById(request, 'ses_9');
    expect(result).toEqual({ ok: false, error: 'Session not found: ses_9' });
  });

  test('the failure copy names the typed id', () => {
    expect(openSessionByIdFailureText('ses_9', 'Session not found: ses_9')).toBe(
      'Chat ses_9 could not be opened: Session not found: ses_9',
    );
  });

  // The field, its refusal and its rejection are behaviour in bot-chats-sheet-test.tsx.
  test('the chats sheet switches only after the read resolves, and hides the field without one', () => {
    const src = readSource(['src', 'components', 'chat', 'bot-chats-sheet.tsx']);
    const submit = src.slice(src.indexOf('const openById'), src.indexOf('const openById') + 900);
    expect(submit.indexOf('await onOpenById(wanted)')).toBeGreaterThan(-1);
    expect(submit).toContain('if (result.ok) await selectSession(wanted);');
    expect(src).toContain('{onOpenById ? (');
  });

  test('the chat screen reads session.get through the live gateway request', () => {
    const src = readChatScreen();
    expect(src).toContain('openSessionById(gatewayRequest, sessionId)');
    expect(src).toContain('onOpenById={handleOpenSessionById}');
  });

  test('the slash path still answers /session get', () => {
    const slash = readSource(['src', 'lib', 'gateway', 'slash-commands.ts']);
    expect(slash).toContain("gatewayRequest('session.get', { sessionId: id })");
  });
});
