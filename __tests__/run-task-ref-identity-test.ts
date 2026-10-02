// V-1 and V-2 are provider wiring, not pure folds: the refs `runTask` installs
// and the approval card it sets. The provider is not rendered here (the run
// path needs a live client); these pin the exact wiring the rendered harness
// would otherwise have to reproduce, the same source-lock pattern the Activity
// owner-action tests use.

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readProvider(): string {
  return nodeFs
    .readFileSync([__dirname, '..', 'src', 'context', 'gateway-provider.tsx'].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

function between(src: string, startMarker: string, endMarker: string): string {
  const start = src.indexOf(startMarker);
  if (start === -1) return '';
  const rest = src.slice(start + startMarker.length);
  const end = rest.indexOf(endMarker);
  return end === -1 ? rest : rest.slice(0, end);
}

describe('overlapping runs keep their own stop handle (V-1)', () => {
  test('the provider keeps one abort controller per run id, not a shared slot', () => {
    const src = readProvider();
    // A single slot could not answer "which run is this stop about": a later
    // /run aborted the earlier run's controller and took its place, so stopping
    // A killed B.
    expect(src).toContain('const runAbortControllersRef = useRef<Map<string, AbortController>>(new Map());');
    expect(src).not.toContain('const runAbortControllerRef = useRef<AbortController | null>(null);');
  });

  test('the run is keyed by its provisional id, re-keyed when the real id arrives', () => {
    const src = readProvider();
    const body = between(src, 'const runTask = useCallback(', '[patchActivityRuns, status],');
    // Installed under the provisional id...
    expect(body).toContain('runAbortControllersRef.current.set(localId, abortController)');
    // ...and moved to the id Activity renders once onStarted names it.
    expect(body).toContain('runAbortControllersRef.current.delete(trackedId.current)');
    expect(body).toContain('runAbortControllersRef.current.set(runId, abortController)');
  });

  test('the finally removes only the handle this call owns', () => {
    const src = readProvider();
    const body = between(src, 'const runTask = useCallback(', '[patchActivityRuns, status],');
    expect(body).toContain('runAbortControllersRef.current.get(trackedId.current) === abortController');
    expect(body).toContain('if (activeRunTaskIdRef.current === trackedId.current)');
    // The map is keyed, so an abandoned run's unwind cannot wipe a later run's
    // handle by clearing a shared reference.
    expect(body).not.toContain('runAbortControllersRef.current = null');
  });

  test('stopActivityRun aborts the run the row names, not whatever is current', () => {
    const src = readProvider();
    const stopFn = between(src, 'const stopActivityRun = useCallback(', '},');
    expect(stopFn).toContain('const controller = runAbortControllersRef.current.get(runId)');
    expect(stopFn).toContain('controller.abort()');
  });
});

describe('an aborted approval wait clears the card (V-2)', () => {
  test('the abort listener drops the pending approval before resolving', () => {
    const src = readProvider();
    const onAbort = between(src, 'const onAbort = () => {', '};');
    expect(onAbort).toContain('setPendingRunApproval(null)');
    expect(onAbort).toContain('resolve({ approved: false })');
  });
});
