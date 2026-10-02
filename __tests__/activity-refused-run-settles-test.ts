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

function readRunsScreen(): string {
  return readSource(['src', 'app', 'runs.tsx']);
}

function readRuns(): string {
  return readSource(['src', 'lib', 'gateway', 'runs.ts']);
}

// `runTask` patches a provisional `local-` Running entry into activityRuns
// BEFORE `executeRun` calls `client.startRun`. When the gateway refuses the
// start, the throw skipped the `onStarted` re-key and the try/finally had no
// catch, so nothing ever settled the provisional — a permanently Running
// ghost in the In-flight filter that only an app kill cleared. The catch now
// settles the tracked id through the existing `patchRun` and rethrows, so
// the `sendChatInput` catch still names the refusal in chat.
describe('activity refused run settles the provisional card', () => {
  test('the runTask throw path settles the tracked provisional as failed', () => {
    const src = readProvider();
    expect(src).toContain('patchRun(trackedId.current, {');
    // The catch settles with a distinction: an operator abort lands as
    // cancelled, the gateway's refusal this test pins as failed. The bare
    // `status: 'failed',` the pin used to ride on lived in the wrong-gateway
    // branch, which now reads `unresolved` instead.
    expect(src).toContain("status: aborted ? 'cancelled' : 'failed',");
    expect(src).toContain('finishedAt: Date.now(),');
  });

  test('the catch rethrows so the chat verdict path still runs', () => {
    const src = readProvider();
    expect(src).toContain('throw error;');
  });

  test('the chat Command-failed bubble and lastError path stay byte-identical', () => {
    const src = readProvider();
    expect(src).toContain('setLastError(message);');
    expect(src).toContain('text: `Command failed: ${message}`,');
  });

  test('the onStarted local-to-real re-key stays byte-identical', () => {
    const src = readProvider();
    // The fold runs when React renders, so it names the id captured BEFORE the
    // ref was re-pointed. Reading `trackedId.current` inside the fold matched
    // nothing — the ref already held the new run — and the row kept its
    // provisional id for good, which is the one the Gate refuses to stop.
    expect(src).toContain('const from = trackedId.current;');
    expect(src).toContain('prev.map((run) => (run.id === from ? { ...run, id: runId } : run))');
    expect(src).toContain('trackedId.current = runId;');
  });

  test('the success settle through patchRun stays byte-identical', () => {
    const src = readProvider();
    expect(src).toContain('status: outcomeToActivityStatus(outcome),');
  });

  test('settleUnresolvedRuns still only re-polls unresolved runs', () => {
    const src = readRuns();
    expect(src).toContain("if (run.status !== 'unresolved') {");
  });

  test('the Runs prompt still clears after a successful start', () => {
    const src = readRunsScreen();
    expect(src).toContain('await sendChatInput(`/run ${prompt}`);');
    expect(src).toContain("setRunPrompt('');");
  });
});
