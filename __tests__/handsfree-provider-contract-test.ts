import { handsfreeEngineFallbackCopy, handsfreeEngineLine } from '@/lib/voice/handsfree-call-copy';

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(...parts: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

function between(src: string, startMarker: string, endMarker: string): string {
  const start = src.indexOf(startMarker);
  if (start === -1) return '';
  const rest = src.slice(start + startMarker.length);
  const end = rest.indexOf(endMarker);
  return end === -1 ? rest : rest.slice(0, end);
}

const provider = readSource('src', 'context', 'handsfree-voice-provider.tsx');
const startAttempt = readSource('src', 'lib', 'voice', 'handsfree-start-attempt.ts');
const layout = readSource('src', 'app', '_layout.tsx');
const reply = readSource('src', 'lib', 'voice', 'handsfree-reply.ts');
const banner = readSource('src', 'components', 'voice', 'handsfree-call-banner.tsx');

describe('the call provider sits outside navigation and inside the gateway', () => {
  test('is mounted between GatewayProvider and FontProvider', () => {
    const open = between(layout, '<GatewayProvider>', '</GatewayProvider>');
    const callAt = open.indexOf('<HandsfreeVoiceProvider>');
    const fontAt = open.indexOf('<FontProvider>');
    expect(callAt).toBeGreaterThan(-1);
    expect(fontAt).toBeGreaterThan(callAt);
  });

  test('exposes the phase, transcript, target label, level and controls', () => {
    for (const key of [
      'phase',
      'active',
      'partial',
      'label',
      'reason',
      'lastEndReason',
      'level',
      'canStart',
      'start',
      'mute',
      'unmute',
      'skipReply',
      'end',
      'approval',
    ]) {
      expect(provider).toMatch(new RegExp(`\\b${key}[?]?:`));
    }
    expect(provider).toContain('useHandsfreeVoice');
  });
});

describe('the phase-to-native wiring table', () => {
  const runEffect = between(
    provider,
    'const runEffect = (effect: HandsfreeEffect) => {',
    'useEffect(() => {\n    runEffectRef.current = runEffect;',
  );

  test('every reducer effect has a native destination', () => {
    expect(runEffect).toContain("case 'start-listening':");
    expect(runEffect).toContain('startListeningWithRetry()');
    expect(runEffect).toContain("case 'stop-listening':");
    expect(runEffect).toContain('stopListening()');
    expect(runEffect).toContain("case 'set-muted':");
    expect(runEffect).toContain('setMuted(effect.muted)');
    // The reducer still names the moment a turn leaves; it is felt, not beeped.
    expect(runEffect).toContain("case 'play-earcon':");
    expect(runEffect).toContain('callCues.sent()');
    expect(provider).not.toContain('playSendEarcon');
    expect(runEffect).toContain("case 'stop-speaking':");
    expect(runEffect).toContain('stopSpeaking()');
    expect(runEffect).toContain("case 'speak-reply':");
    expect(runEffect).toContain("case 'stop-session':");
    expect(runEffect).toContain('teardown()');
    expect(runEffect).toContain("case 'send-turn':");
    expect(runEffect).toContain('performSend(effect.text)');
  });

  test('the native events are all subscribed, and level stays out of the reducer', () => {
    for (const event of [
      'partial',
      'final',
      'noSpeech',
      'speechFinished',
      'interruption',
      'endRequested',
      'fatalError',
      'bargeIn',
      'level',
    ]) {
      expect(provider).toContain(`addListener('${event}'`);
    }
    // speechFinished and bargeIn both reopen listening through the reducer.
    expect(provider).toContain("dispatch({ type: 'speechFinished' })");
    expect(provider).toContain("dispatch({ type: 'bargeIn' })");
    // The amplitude sample is banner-only, and it is level data: a shared
    // value the Skia dot reads on the UI thread, never a state write that
    // would redraw the banner per sample.
    expect(provider).toContain('level.value = clampLevel(event.level)');
  });

  test('a send stops listening first, then sends the accumulated turn', () => {
    const sendEffect = provider.indexOf("case 'send-turn':");
    const stop = provider.indexOf("case 'stop-listening':");
    expect(stop).toBeGreaterThan(-1);
    // The reducer orders stop-listening before send-turn; the provider runs
    // effects in order, so listening is stopped before the send is handed over.
    expect(stop).toBeLessThan(sendEffect);
    expect(provider).toContain("source: 'handsfree-call'");
    expect(provider).toContain('messageId: id');
  });

  test('End and the notification End take the same path', () => {
    // The notification's End carries a reason: the platform also ends a call
    // nobody asked to end when its foreground service dies, and that is a
    // different fact from the operator walking away from their own call. It
    // still reaches the reducer's one terminal end.
    expect(provider).toContain("type: 'endRequested'");
    expect(provider).toContain(
      "reason: event.reason === 'app-killed' ? 'app-killed' : undefined",
    );
    expect(provider).toContain("dispatch({ type: 'end' })");
  });
});

describe('one send per completed turn', () => {
  test('performSend is invoked only by the reducer’s send-turn effect', () => {
    const calls = provider.match(/void performSend\(/g) ?? [];
    // Exactly one call site, and it is the send-turn effect.
    expect(calls.length).toBe(1);
    expect(provider).toContain("case 'send-turn':\n        void performSend(effect.text);");
  });

  test('the turn is sent with a fresh voice-call id and recovery is cleared only after sent', () => {
    expect(provider).toContain("createMessageId('voice-call')");
    expect(provider).toContain("if (outcome === 'sent')");
    expect(provider).toContain('clearHandsfreeRecovery(thread)');
    // The words are persisted as they arrive and promoted on teardown.
    expect(provider).toContain('saveHandsfreeRecovery');
    expect(provider).toContain('promoteHandsfreeRecovery');
  });

  test('busy, offline and failed outcomes are terminal through the reducer', () => {
    expect(provider).toContain("{ type: 'send-busy' }");
    expect(provider).toContain("{ type: 'send-offline' }");
    expect(provider).toContain("{ type: 'send-failed' }");
  });
});

describe('a long streaming reply does not kill the call at the watchdog', () => {
  // A reply that appeared proves the turn left; the watchdog's own contract is
  // a reply nothing produced, so it is disarmed on the reply-appeared edge.
  test('the watchdog is cleared on the reply-appeared edge, not only when speech starts', () => {
    const watcher = between(
      provider,
      'const turnId = turnIdRef.current;',
      'streamReplyText(reply.text',
    );
    const clearAt = watcher.indexOf('clearWatchdog()');
    const replyAt = watcher.indexOf("dispatch({ type: 'reply-appeared' })");
    expect(clearAt).toBeGreaterThan(-1);
    expect(replyAt).toBeGreaterThan(-1);
    // Clearing runs at the SAME stateful edge, before the phase turns.
    expect(clearAt).toBeLessThan(replyAt);
    expect(watcher).not.toContain("dispatch({ type: 'end' })");
  });

  test('a watchdog that still fires while a reply id is bound reopens the mic, not the call', () => {
    const arm = between(provider, 'const armWatchdog = useCallback(', '}, [clearWatchdog, dispatch]);').trim();
    const fire = between(arm, 'watchdogRef.current = setTimeout(() => {', '}, HANDSFREE_REPLY_WATCHDOG_MS);');
    expect(fire).toContain('replyIdRef.current');
    // The fire branches on the reply id: a bound id is the reply-failed reopen
    // arm, no id is still a genuinely silent turn and stays send-failed.
    expect(fire).toMatch(/replyIdRef\.current\s*\?\s*\{\s*type:\s*'reply-failed'\s*\}\s*:\s*\{\s*type:\s*'send-failed'\s*\}/);
  });
});

describe('reply correlation and progressive speech', () => {
  test('the send promise does not move the phase; the placeholder does', () => {
    expect(provider).toContain('handsfreeReplyForTurn(messages, turnId)');
    const sending = between(provider, "if (phase === 'sending') {", "if (phase === 'waiting') {");
    expect(sending).toContain("dispatch({ type: 'reply-appeared' })");
    const waiting = between(provider, "if (phase === 'waiting') {", 'streamReplyText(reply.text');
    expect(waiting).toContain("dispatch({ type: 'reply-content' })");
    // The send promise only clears recovery / arms the watchdog; it never moves
    // the phase.
    const send = between(provider, 'const performSend = useCallback(', 'const runEffect =');
    expect(send).not.toContain('reply-appeared');
    expect(send).not.toContain("dispatch({ type: 'reply-content' })");
  });

  test('progressive speech reuses the pure planner and the native bound', () => {
    expect(provider).toContain('planHandsfreeSpeech');
    expect(provider).toContain('availabilityRef.current?.maxSpeechInputLength');
    expect(provider).toContain('streamReplyText(reply.text, Boolean(reply.streaming))');
  });

  test('a mutated stream falls back to wait-for-completion for the turn', () => {
    expect(provider).toContain('if (plan.mutated) {');
    expect(provider).toContain('fallbackRef.current = true');
    expect(provider).toContain('waitForCompletion: fallbackRef.current');
  });

  test('the call path never imports expo-speech', () => {
    expect(provider).not.toContain('expo-speech');
    expect(reply).not.toContain('expo-speech');
  });

  test('a failed or retracted reply is handled, never spoken to the end', () => {
    expect(provider).toContain('isFailedReply(reply)');
    expect(provider).toContain("{ type: 'reply-failed' }");
  });
});

describe('owning the audio and releasing it', () => {
  test('the B2 guard is taken on start and released on teardown', () => {
    expect(provider).toContain('beginHandsfreeCall()');
    expect(provider).toContain('endHandsfreeCall()');
    expect(provider).toContain('await stopSpeech()');
  });

  test('teardown is once, on terminal and on unmount', () => {
    expect(provider).toContain('if (endingRef.current) return;');
    expect(provider).toContain('teardownRef.current');
    expect(provider).toContain('void teardownRef.current();');
  });
});

describe('start preconditions and captured target', () => {
  test('start takes the caller-built target and checks every precondition', () => {
    expect(provider).toContain('async (target: HandsfreeCallTarget): Promise<HandsfreeStartAttempt>');
    expect(provider).toContain('evaluateHandsfreeStart({');
    expect(provider).toContain('appState: AppState.currentState');
    expect(provider).toContain('targetGatewayId: target.gatewayId');
    expect(provider).toContain('pendingRunApproval: Boolean(snapshot.pendingRunApproval)');
  });

  test('start names each failure through evaluateHandsfreeStart, and the phone engine still opens a native session', () => {
    expect(provider).toContain('evaluateHandsfreeStart');
    expect(provider).toContain("startSession({ title: target.label, startId })");
  });

  test('a refusal returns to idle and starts no service', () => {
    expect(provider).toContain("dispatch({ type: 'start-refused' })");
    expect(provider).toContain("if (decision.kind === 'stop')");
  });

  test('a missing device identity is named, not swallowed as a generic unavailable', () => {
    expect(provider).toContain("isDeviceIdentityError(err) ? 'identity-unavailable' : 'device-params-failed'");
  });

  test('the microphone is asked before the Gate grant and before the start phase moves', () => {
    // The first call after install spent the start's budgets behind the OS
    // dialog. The preflight must precede both the Gate grant and the phase
    // change that arms anything, so the dialog cannot sit inside a timed start.
    const start = between(provider, 'const start = useCallback(', 'const mute = useCallback(');
    const ask = start.indexOf('await askForCallMicrophone(module)');
    const gate = start.indexOf('return startGateCall(target, module, read)');
    const starting = start.indexOf("sessionRef.current = dispatch({ type: 'start' })");
    expect(ask).toBeGreaterThan(-1);
    expect(gate).toBeGreaterThan(ask);
    expect(starting).toBeGreaterThan(ask);
    expect(start).toContain("if (microphone === 'denied')");
  });

  test('the captured gateway, session and Bot are watched, and any move ends the call', () => {
    expect(provider).toContain("dispatch({ type: 'thread-changed' })");
    expect(provider).toContain('activeGateway?.id !== target.gatewayId');
    expect(provider).toContain("(currentSessionId ?? '') !== (target.sessionId ?? '')");
    expect(provider).toContain('(selectedBotId ?? undefined) !== (target.botId ?? undefined)');
    expect(provider).toContain("dispatch({ type: 'disconnect' })");
  });

  test('no backend-name branch and no invented realtime capability', () => {
    expect(provider).not.toMatch(/hermes|opencode|codex|claude-code/i);
    expect(provider).not.toContain('realtime-voice');
  });
});

describe('starting a call cannot strand the provider', () => {
  const start = between(provider, 'const start = useCallback(', 'const mute = useCallback(');

  test('listeners attach before the native session starts, so early events land', () => {
    const subscribeAt = start.indexOf('subscribe(module)');
    const startAt = start.indexOf('module.startSession(');
    expect(subscribeAt).toBeGreaterThan(-1);
    expect(startAt).toBeGreaterThan(subscribeAt);
  });

  test('a native start that throws is refused, never left in starting', () => {
    // The start is awaited through the deadline now, but a rejection is still
    // the native call's own failure rather than a timeout, so the await stays
    // inside the same try: the bounded call, not a bare one.
    expect(start).toMatch(
      /try\s*\{\s*outcome = await deadline\.guard\([^;]*module\.startSession\(\{ title: target\.label, startId \}\)\s*,?\s*\)\s*;\s*\}\s*catch/,
    );
    // A throw is the refusal path — mapped to `unavailable` and then refused,
    // which is what keeps the phase from sitting at `starting`. Only a deadline
    // expiry is a timeout, and that is the one branch that returns early.
    expect(start).toMatch(/if \(isStartTimeout\(err\)\) \{[\s\S]*?return \{ result: 'start-timed-out'/);
    expect(start).toContain("outcome = 'unavailable'");
    expect(start).toContain("dispatch({ type: 'start-refused' })");
    expect(start).toContain("unsubscribe('phone-start-refused')");
  });

  test('a session that a fatal event already ended is not reported as started', () => {
    expect(start).toContain("sessionRef.current.phase !== 'starting'");
  });
});

describe('a listen that could not start is retried, then named', () => {
  test('the start-listening effect awaits the boolean and fails the call only after retries', () => {
    const listen = between(provider, 'const startListeningWithRetry = useCallback(', '}, [dispatch]);');
    expect(listen).toContain('await module.startListening()');
    expect(listen).toContain('HANDSFREE_LISTEN_RETRY_LIMIT');
    expect(listen).toContain("dispatch({ type: 'fatalError', reason: 'recognition-failed' })");
    // The boolean is now "ready", not "posted". A cold Samsung bind takes
    // seconds, so eight 150 ms tries (1.2 s) still ends the call too early.
    expect(provider).toMatch(/HANDSFREE_LISTEN_RETRY_LIMIT = 40/);
  });
});

describe('the Call control is not hidden by ordinary chat activity', () => {
  test('canStart no longer depends on a stream, a command or an approval', () => {
    const canStart = between(provider, 'const canStart =', ';');
    expect(canStart).not.toContain('isSending');
    expect(canStart).not.toContain('isCommandRunning');
    expect(canStart).not.toContain('pendingRunApproval');
  });

  test('the provider reports what blocks a start instead', () => {
    expect(provider).toContain('startBlocker: handsfreeStartBlocker(');
  });
});

describe('the availability probe recovers on its own', () => {
  const probe = between(provider, '// Read the device\'s call capability', '// A call is bound to the gateway');

  test('re-probes when the app returns to the foreground', () => {
    expect(probe).toContain("AppState.addEventListener('change'");
  });

  test('retries a probe that answered no recognition or threw', () => {
    expect(probe).toContain('HANDSFREE_PROBE_RETRIES');
  });
});

describe('a dead media socket is retried, including a clean close', () => {
  test('socket_closed is retryable the same way socket_failed is', () => {
    const retry = between(
      provider,
      'function isRetryableSocketFailure',
      'function gateFrame',
    );
    // The Gate's idle timeout and restart close without an ended frame, as
    // socket_closed. Treating only socket_failed as retryable ended a call the
    // Gate would still have accepted a re-attach on.
    expect(retry).toMatch(/socket_closed|isGateSocketGone/);
  });
});

describe('a Gate-powered call is one transport away from the phone engine', () => {
  test('start branches on the transport, not on an engine or backend name', () => {
    expect(provider).toContain("target.transport === 'gate' ? 'gate' : 'phone'");
    expect(provider).toContain('startGateCall');
    expect(provider).toContain('openGateVoiceSession');
    expect(provider).toContain('startGateMedia');
    expect(provider).toContain("addListener('gate'");
    expect(provider).toContain('reduceGateCall');
    expect(provider).toContain('sendGateControl');
    expect(provider).toContain('reloadHistory');
    // Still no backend-name branch anywhere in the provider.
    expect(provider).not.toMatch(/hermes|opencode|claude-code/i);
  });

  test('the phone engine effects are inert while the Gate owns the loop', () => {
    expect(provider).toContain('if (gateModeRef.current) {');
    expect(provider).toContain("if (effect.kind === 'stop-session') void teardown();");
  });

  test('the Gate banner is folded from frames and the session is ended once', () => {
    expect(provider).toContain('appPhaseForGate(gateBanner.phase)');
    expect(provider).toContain('stopGateMedia');
    expect(provider).toContain("gatewayRequest('voice.session.stop'");
  });
});

describe('a call names the engine it is using and never hides a fallback', () => {
  test('the provider carries the engine and the reason the Gate fell back', () => {
    expect(provider).toContain('engineReason: engineInfo?.reason');
    expect(provider).toContain('engine: attempt.grant.engine');
    expect(provider).toContain("setEngineInfo({ engine: 'phone' })");
    expect(provider).toContain('engine?: string;');
    expect(provider).toContain('engineReason?: string;');
  });

  test('the banner draws the engine and the fallback reason', () => {
    expect(banner).toContain('handsfreeEngineLine(engine)');
    expect(banner).toContain('handsfreeEngineFallbackCopy(engine, engineReason)');
    // In the operator's words, never the Gate's engine id.
    expect(handsfreeEngineLine('local')).toBe('voice on this PC');
    expect(handsfreeEngineLine('phone')).toBe('voice on this phone');
    expect(handsfreeEngineLine('codex')).toBe('voice through ChatGPT');
    expect(handsfreeEngineLine(undefined)).toBeNull();
    // A fallback gets a sentence of its own, where it cannot be truncated away.
    expect(handsfreeEngineFallbackCopy('phone', 'the PC voice models are still loading.')).toBe(
      'Voice is on this phone: the PC voice models are still loading.',
    );
    expect(handsfreeEngineFallbackCopy('local', undefined)).toBeNull();
    expect(banner).not.toContain('Using {engine}');
  });
});

// The abandoned first attempt, end to end. The deadline added to the Gate
// chain left three holes the reducer's own new event was meant to cover: the
// provider never dispatched it (so `start-timeout` was unreachable and a start
// that ran out of budget was folded into a precondition refusal), the phone
// engine's native start had no deadline at all, and the device identity read
// that runs after the phase has already moved to `starting` was unbounded.
describe('a start that never answers is abandoned on both transports', () => {
  const gateStart = between(
    provider,
    'const startGateCall = useCallback(',
    'const start = useCallback(',
  );
  const start = between(provider, 'const start = useCallback(', 'const mute = useCallback(');

  test('an abandoned start reports its own reason on both transports', () => {
    // A refusal means a precondition the sheet should have blocked. Running out
    // of budget is a different fact, and the reducer has a distinct event for
    // it — one that must be reachable from both call sites, not only written.
    const dispatches = provider.split("dispatch({ type: 'start-timeout' })").length - 1;
    expect(dispatches).toBeGreaterThanOrEqual(2);
    expect(gateStart).toContain("attempt.result === 'start-timed-out'");
    expect(start).toContain("dispatch({ type: 'start-timeout' })");
    expect(start).toContain('isStartTimeout(');
  });

  test('the phone engine\u2019s native start runs under the same deadline', () => {
    // `module.startSession` is the OS prompt the deadline module names
    // explicitly: an answer that never comes left the phase at `starting`,
    // which is the whole bug this patch exists to close.
    expect(start).toContain('startDeadline(');
    expect(start).toMatch(
      /deadline\.guard\(\s*'the microphone prompt',\s*module\.startSession\(\{ title: target\.label, startId \}\)\s*,?\s*\)/,
    );
    expect(start).toContain('deadline.dispose()');
  });

  test('nothing after the call is declared starting is left unbounded', () => {
    // The device identity is read after `dispatch({ type: 'start' })`, so a
    // secure-store call that never answers strands the start the same way.
    expect(gateStart).toMatch(/budget\.guard\('the device identity'/);
    // ONE budget for the whole Gate start. It used to mint one for the identity
    // and hand the chain a second, so a Gate that black-holed both held the
    // sheet on "Starting" for twice the timeout the constant advertises.
    expect(gateStart).toContain('const budget = startDeadline()');
    expect(gateStart).toContain('deadline: budget');
    expect(gateStart.match(/startDeadline\(/g)?.length).toBe(1);
    // Disposed from a `finally`, not after the await: a chain that rethrows
    // would otherwise leave the timer pending, and a timer nobody disposed
    // rejects a promise nothing is racing any more.
    expect(gateStart).toContain('.finally(() => budget.dispose())');
  });

  test('an abandoned native start is cancelled on both transports, without reaching a newer retry', () => {
    // Clearing the JS refs does not cancel the native start: it may still be
    // waiting on the OS permission dialog, and a late grant would open a
    // microphone during the retry the timeout invites. Both the phone path and
    // the Gate path cancel the exact attempt, by the id it started with; the
    // native side ignores a superseded id, so the retry's newer attempt owns
    // the next service.
    expect(start).toContain('cancelNativeSession(module, startId)');
    expect(gateStart).toContain('cancelStartSession: (startId) => cancelNativeSession(module, startId)');
    expect(start).toContain('newHandsfreeStartId()');
    expect(gateStart).toContain('startSession: (title, startId) => {');
    expect(gateStart).toMatch(/module\.startSession\(\{ title, startId, openUrl \}\)/);
    expect(gateStart).toContain('botChatLink(');
    // The cancel is keyed by the attempt's own id and its failure is swallowed,
    // so a sync throw or a rejection cannot strand the start or leak.
    expect(startAttempt).toContain('input.startSession(input.target.label, startId)');
    expect(startAttempt).toContain('cancelNativeStart(input.cancelStartSession, startId)');
    expect(startAttempt).toMatch(/void Promise\.resolve\(cancel\(startId\)\)\.catch\(\(\) => undefined\)/);
  });

  test('the Gate media start carries its attempt id, and a media failure cancels native by that id', () => {
    // The native session opened before the media link failed, so releasing the
    // Gate grant alone leaves the microphone live. The media options carry the
    // attempt id so a delayed old open cannot replace a newer socket, and every
    // post-native-start failure cancels the exact attempt.
    expect(startAttempt).toMatch(
      /startGateMedia\(\{[\s\S]*?voiceSessionId: parsed\.voiceSessionId,[\s\S]*?startId,\s*\}\)/,
    );
    expect(startAttempt).toMatch(
      /if \(!started \|\| \(spoken !== null && spoken !== 'frame'\)\) \{[\s\S]*?cancelNativeStart\(input\.cancelStartSession, startId\)/,
    );
    expect(startAttempt).toMatch(
      /if \(nativeInvoked\) cancelNativeStart\(input\.cancelStartSession, startId\)/,
    );
  });

  test('a Gate start that runs out of budget is delivered as a timeout, not a refusal', () => {
    // The old timeout branch ran refuseGateStart() first, dispatching
    // `start-refused`; the reducer left `starting` on that event, so the
    // `start-timeout` that followed was inert and the retry reset never ran.
    // The reset must detach listeners and refs WITHOUT dispatching, and the
    // timeout event must be the one the reducer hears.
    const timeoutBranch = gateStart.slice(
      gateStart.indexOf("if (attempt.result === 'start-timed-out')"),
      gateStart.indexOf("if (attempt.result !== 'started'"),
    );
    expect(timeoutBranch).toContain('abandonGateStart()');
    expect(timeoutBranch).not.toContain('refuseGateStart()');
    expect(timeoutBranch).toContain("dispatch({ type: 'start-timeout' })");
    // The inner chain already logged the timeout once with the link that went
    // quiet; the provider must not log it again.
    expect(timeoutBranch).not.toContain('logHandsfreeStart');
    // Both timeout exits (identity and chain) reset without a refusal.
    expect(gateStart.match(/abandonGateStart\(\)/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(gateStart).not.toMatch(/refuseGateStart\(\);[\s\S]{0,200}?start-timeout/);
    // The reset helper detaches listeners and refs but never dispatches.
    const abandon = between(provider, 'const abandonGateStart = useCallback(', 'const refuseGateStart = useCallback(');
    expect(abandon).toContain("unsubscribe('abandon-gate-start')");
    expect(abandon).not.toContain('dispatch(');
    // The normal refusal path is preserved.
    expect(provider).toContain("dispatch({ type: 'start-refused' })");
  });
});

// A chunk the platform refused was recorded as spoken before the refusal could
// be seen, so it was never offered again and the phase sat on "Speaking" with
// no watchdog to release it. Text is now committed only what the platform
// actually took, a refusal is a bounded retry, and the retries running out is
// the reducer's own `reply-failed` (no speech started) rather than a park.
describe('a refused chunk is retried, never recorded as spoken', () => {
  const stream = between(
    provider,
    'const streamReplyText = useCallback(',
    'const performSend = useCallback(',
  );

  test('spoken text is committed only after speak answers true', () => {
    const ask = stream.indexOf('module.speak(');
    const refused = stream.indexOf('if (!accepted) {');
    const commit = stream.indexOf('spokenRef.current = plan.spoken');
    expect(ask).toBeGreaterThan(-1);
    expect(refused).toBeGreaterThan(ask);
    expect(commit).toBeGreaterThan(refused);
    // The commit is on the accepted branch alone: a `false` answer and a
    // rejection both go back to `offer` with the chunk still unrecorded, and it
    // is the newest text that is planned next, never a re-offer of what failed.
    expect(stream).toMatch(/\(accepted\) => \{\s*if \(!accepted\)/);
    expect(stream).toMatch(
      /\(error: unknown\) => \{\s*offer\(text, retriesLeft, error instanceof Error \? error\.message : String\(error\)\);/,
    );
  });

  test('a refusal is a bounded retry, and the retries running out reopens the microphone', () => {
    expect(provider).toContain('const HANDSFREE_SPEAK_RETRY_MS = 250;');
    expect(provider).toContain('const HANDSFREE_SPEAK_RETRY_LIMIT = 5;');
    // The retry is the same chunk offered again, not a new plan of newer text:
    // the text stays what the platform refused.
    expect(stream).toMatch(
      /speakRetryTimerRef\.current = setTimeout\(\(\) => \{[\s\S]*?offer\(text, retriesLeft - 1, null\);[\s\S]*?\}, HANDSFREE_SPEAK_RETRY_MS\);/,
    );
    // Exhausted retries end the speaking phase honestly: no speech started, so
    // the call reopens the microphone for the next turn instead of parking.
    expect(stream).toMatch(
      /if \(retriesLeft <= 0\) \{[\s\S]*?recordFailure\([\s\S]*?dispatch\(\{ type: 'reply-failed' \}\);/,
    );
  });

  test('only one speak or retry is in flight per reply, and a new reply never inherits it', () => {
    // Every streamed delta runs this, and each parks its text while a speak is
    // already in flight rather than starting an overlapping one.
    expect(stream).toContain('speakTextRef.current = { fullText, streaming };');
    expect(stream).toContain('if (speakBusyRef.current) return;');
    // ...and the flag is actually claimed, or the guard above is decoration.
    expect(stream).toContain('speakBusyRef.current = true;');
    // A delta that arrived during the speak is another pass; one that did not is
    // not. The parked text is a fresh object every run, so the comparison is the
    // text itself — comparing identity re-planned on every accepted chunk.
    expect(stream).toMatch(
      /const newest = speakTextRef\.current;\s*if \(newest && \(newest\.fullText !== text\.fullText \|\| newest\.streaming !== text\.streaming\)\) \{\s*offer\(newest, HANDSFREE_SPEAK_RETRY_LIMIT, null\);/,
    );
    // The retry belongs to one reply: a new turn, a stop and an unmount all
    // clear it, so a chunk refused for the previous reply is never offered here.
    const reset = between(provider, 'const resetSpeech = useCallback(', 'const unsubscribe = useCallback(');
    expect(reset).toMatch(/clearTimeout\(speakRetryTimerRef\.current\)/);
    expect(reset).toContain('speakTextRef.current = null');
    const unmount = between(provider, 'void teardownRef.current();', '}, [clearGateMute]);');
    expect(unmount).toMatch(/clearTimeout\(speakRetryTimerRef\.current\)/);

    // The text is committed only while this is still the reply being spoken: a
    // barge-in, a Skip or an End resets the plan, and a speak already in the air
    // must not write its text into the next turn's plan as if it were spoken.
    expect(provider).toContain('const speakEpochRef = useRef(0);');
    expect(reset).toContain('speakEpochRef.current += 1;');
    expect(stream).toContain('const epoch = speakEpochRef.current;');
    // A late answer neither commits into the next turn's plan nor releases the
    // next turn's claim on the single speak slot: `resetSpeech` did that.
    expect(stream).toContain('if (speakEpochRef.current !== epoch) return;');
    expect(stream).toMatch(
      /refusedAs: string \| null,\s*\): void => \{[\s\S]*?if \(speakEpochRef\.current !== epoch\) return;/,
    );
  });
});

// In Gate mode the banner folds the moment Mute is tapped, which is the right
// moment for the operator and the wrong moment to call it true. The Gate's own
// `phase` frame is the authority: a refused frame, a rejection, or five seconds
// of silence puts the previous phase back, and a frame that does arrive always
// wins.
describe('an optimistic Gate mute is confirmed or rolled back', () => {
  const mute = between(provider, 'const mute = useCallback(', 'const unmute = useCallback(');
  const unmute = between(provider, 'const unmute = useCallback(', 'const skipReply = useCallback(');

  test('both controls fold immediately and roll back on a refused or failed frame', () => {
    expect(provider).toContain('const GATE_MUTE_CONFIRM_MS = 5_000;');
    expect(mute).toContain('foldGateMute(true)');
    expect(unmute).toContain('foldGateMute(false)');
    for (const control of [mute, unmute]) {
      // A `false` from the native send and a rejected send are the same fact: the
      // Gate never heard it, so the banner goes back.
      expect(control).toContain('rollbackGateMute(');
      expect(control).not.toContain('void moduleRef.current?.sendGateControl');
    }
  });

  test('a phase frame confirms the fold only when it reflects the request, and the wait is cleared on end and unmount', () => {
    // The phase frame that accompanies every turn transition arrives BEFORE the
    // Gate has read the control frame, so treating any of them as a confirmation
    // dropped the five-second rollback that was the only thing that could put an
    // unapplied mute back. A phase that does not reflect the pending request
    // leaves the wait running.
    expect(provider).toContain('function phaseConfirmsMute(phase: VoicePhase, requested: boolean)');
    const fold = between(provider, 'const fold = (frame: string) => {', "module.addListener('gate'");
    expect(fold).toMatch(
      /pending\.t === 'phase'|parsed\.t === 'phase' && phaseConfirmsMute\(parsed\.phase, pending\.requested\)/,
    );
    expect(fold).not.toMatch(/isGatePhaseFrame/);
    // The fold and its five-second wait live together, and the wait is armed even
    // before the frame is sent: a socket that never answers is rolled back too.
    const gateMute = between(provider, 'const foldGateMute = useCallback(', 'const resetSpeech = useCallback(');
    expect(gateMute).toMatch(
      /setTimeout\(\(\) => rollbackGateMute\('[^']+'\), GATE_MUTE_CONFIRM_MS\)/,
    );
    expect(gateMute).toContain('clearGateMute()');
    expect(gateMute).toContain('requested: muted');
    expect(between(provider, 'const teardown = useCallback(', 'useEffect(() => {\n    teardownRef.current')).toContain('clearGateMute()');
    const unmount = between(provider, 'void teardownRef.current();', '}, [clearGateMute]);');
    expect(unmount).toContain('clearGateMute()');
  });

  test('a rollback is logged, and it puts back the mute the Gate never took', () => {
    const rollback = between(provider, 'const rollbackGateMute = useCallback(', 'const foldGateMute = useCallback(');
    expect(rollback).toContain('pending.previous.phase');
    expect(rollback).toContain('muted: pending.previous.muted');
    expect(rollback).toContain('console.warn');
    expect(rollback).toContain('setGateBanner(next)');
    // Direct setGateBanner used to skip noteWaiting, so a rollback off thinking
    // left "Still waiting on the PC… Ns" counting under a phase that was not.
    expect(rollback).toContain('noteWaiting(');
  });

  test('the optimistic mute fold also keeps the slow-turn stamp in step', () => {
    const foldMute = between(provider, 'const foldGateMute = useCallback(', 'const resetSpeech = useCallback(');
    expect(foldMute).toContain('noteWaiting(');
  });
});

// The banner's Mute control follows the real state, which now includes a mute
// taken while a turn was still in flight: the microphone is already off, and the
// label must say so before the phase itself reaches `muted`.
describe('the Mute label follows the state, not the phase alone', () => {
  test('the context reports muted from the state as well as from the phase', () => {
    expect(provider).toMatch(
      /const muted = phase === 'muted' \|\| \(!gateLive && session\.muteIntent === true\);/,
    );
    expect(provider).toMatch(/^\s*muted: boolean;$/m);
  });

  test('the banner draws the control from the reported state', () => {
    expect(banner).toContain('muted');
    expect(banner).not.toContain("const muted = phase === 'muted'");
    expect(banner).toContain("onPress={muted ? unmute : mute}");
  });
});
