declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(rel: string[]): string {
  return nodeFs.readFileSync([__dirname, '..', ...rel].join(SEP), 'utf8').replace(/\r\n/g, '\n');
}

function readProvider(): string {
  return readSource(['src', 'context', 'gateway-provider.tsx']);
}

function readRuns(): string {
  return readSource(['src', 'app', 'runs.tsx']);
}

// `startRun` cleared `runPrompt` after `await sendChatInput('/run …')`
// unconditionally, but `sendChatInput` catches every slash refusal
// internally (lastError + a chat "Command failed" bubble) and resolves
// void — so the Runs screen could not tell refusal from success and the
// operator's draft vanished even though nothing started. `sendChatInput`
// now reports the command outcome to its caller and Runs clears the
// prompt only when the command actually completed.
describe('activity refused run keeps the typed prompt', () => {
  test('sendChatInput reports the command outcome instead of resolving void', () => {
    const src = readProvider();
    expect(src).toContain('SendChatInputOutcome');
    expect(src).toContain("return 'complete';");
    expect(src).toContain("return 'error';");
  });

  test('the Runs page no longer keeps a start prompt', () => {
    const src = readRuns();
    expect(src).toContain('<Redirect href="/routines" />');
    expect(src).not.toContain('setRunPrompt');
  });

  test('the chat Command-failed bubble and lastError path stay byte-identical', () => {
    const src = readProvider();
    expect(src).toContain('setLastError(message);');
    expect(src).toContain('text: `Command failed: ${message}`,');
    expect(src).toContain("status: 'error', ephemeral: true");
  });

  test('the offline-queue busy-slash and confirmation early returns still resolve as today', () => {
    const src = readProvider();
    // Queued with the destination the caller named (no caller but a quick reply
    // names one), and still the operator's trimmed words that are parked.
    expect(src).toContain('queueOfflineInput(trimmed, { botId: options?.botId, sessionId: options?.sessionId });');
    expect(src).toContain("appendLocalMessage('assistant', busySlash.note);");
    expect(src).toContain('setPendingConfirmation(preview);');
  });

  test('the success bubble still lands as complete with the transcript write', () => {
    const src = readProvider();
    expect(src).toContain("status: 'complete',");
    expect(src).toContain('void updateTranscript(');
  });

  test('the Runs page no longer retries a Hermes run from a card', () => {
    const src = readRuns();
    expect(src).not.toContain('retryingRef');
    expect(src).not.toContain('RETRY_REFUSED_COPY');
  });
});
