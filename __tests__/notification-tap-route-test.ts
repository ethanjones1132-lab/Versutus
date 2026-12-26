import { APPROVAL_NOTICE_DATA_KIND } from '@/lib/notifications/categories';
import {
  REPLY_NOTICE_DATA_KIND,
  RUN_NOTICE_DATA_KIND,
  routeForTap,
  routineAlertDestination,
  type TapRoute,
} from '@/lib/notifications/tap-route';
import {
  ROUTINE_NOTICE_DATA_KIND,
  routineNoticeData,
} from '@/lib/notifications/routine-schedule';
import {
  WEEKLY_REPORT_NOTICE_DATA_KIND,
  weeklyReportNoticeData,
} from '@/lib/notifications/weekly-report-schedule';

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

test('a plan notice opens Usage, and it and a result name the PC they came from', () => {
  expect(routeForTap({ kind: 'usage', planId: 'chatgpt', gatewayKey: 'pc' })).toEqual({ kind: 'usage', gatewayKey: 'pc' });
  expect(routeForTap({ kind: 'usage' })).toEqual({ kind: 'usage' });
  expect(routeForTap({ kind: 'automation', runId: 'r1', gatewayKey: 'pc' })).toEqual({ kind: 'automation', runId: 'r1', gatewayKey: 'pc' });
  expect(readSource('src', 'app', '_layout.tsx')).toContain("if (route?.kind === 'usage') return { pathname: '/usage', pc: route.gatewayKey };");
});

test('button tap carries only the run and Gate identity',()=>{
  expect(routeForTap({kind:'button',runId:'r1',gatewayKey:'pc'})).toEqual({kind:'button',runId:'r1',gatewayKey:'pc'});
  expect(routeForTap({kind:'button',runId:''})).toBeNull();
});
const layout = () => readSource('src', 'app', '_layout.tsx');

function between(src: string, startMarker: string, endMarker: string): string {
  const start = src.indexOf(startMarker);
  if (start === -1) return '';
  const rest = src.slice(start + startMarker.length);
  const end = rest.indexOf(endMarker);
  return end === -1 ? rest : rest.slice(0, end);
}

describe('routeForTap (pure notification tap routing)', () => {
  test('a routine notice routes to its routine by kind', () => {
    const route: TapRoute | null = routeForTap(routineNoticeData('job-1', 'scout'));
    expect(route).toEqual({ kind: 'routine', jobId: 'job-1', botId: 'scout' });
  });

  test('a run notice routes to its run by kind', () => {
    expect(routeForTap({ kind: RUN_NOTICE_DATA_KIND, runId: 'run-7' })).toEqual({
      kind: 'run',
      runId: 'run-7',
    });
  });

  test('an A5 routine notice routes to its routine by kind', () => {
    const route: TapRoute | null = routeForTap({ kind: 'routine', jobId: 'job-1', botId: 'scout' });
    expect(route).toEqual({ kind: 'routine', jobId: 'job-1', botId: 'scout' });
  });

  test('a half-shaped A5 routine notice is not routed', () => {
    expect(routeForTap({ kind: 'routine', jobId: 'job-1' })).toBeNull();
    expect(routeForTap({ kind: 'routine', botId: 'scout' })).toBeNull();
    expect(routeForTap({ kind: 'routine', jobId: '', botId: 'scout' })).toBeNull();
  });

  test('the local routine-due spelling still routes', () => {
    const route: TapRoute | null = routeForTap(routineNoticeData('job-1', 'scout'));
    expect(route).toEqual({ kind: 'routine', jobId: 'job-1', botId: 'scout' });
  });

  test('a routine payload with an empty bot id is not routed', () => {
    // The producer-side contract: a routine notice names the Bot its routine
    // belongs to, or it is withheld. A payload that names none must never open
    // a Bot Chat (or fall through to nothing) — so it is unrecognized.
    expect(routeForTap(routineNoticeData('job-1', ''))).toBeNull();
  });

  test('a run notice drops extra bot metadata', () => {
    expect(
      routeForTap({ kind: RUN_NOTICE_DATA_KIND, runId: 'run-7', botId: 'scout' }),
    ).toEqual({ kind: 'run', runId: 'run-7' });
  });

  test('a reply notice routes to its session and carries its optional bot', () => {
    const route: TapRoute | null = routeForTap({
      kind: REPLY_NOTICE_DATA_KIND,
      sessionId: 'session-7',
      botId: 'scout',
    });
    expect(route).toEqual({ kind: 'reply', sessionId: 'session-7', botId: 'scout' });
  });

  test('a reply without a session id is not routed', () => {
    expect(routeForTap({ kind: REPLY_NOTICE_DATA_KIND, botId: 'scout' })).toBeNull();
    expect(routeForTap({ kind: REPLY_NOTICE_DATA_KIND, sessionId: '' })).toBeNull();
  });

  test('a question tap with a Bot and session routes where a Bot reply tap goes', () => {
    expect(
      routeForTap({
        kind: 'question',
        questionId: 'q-1',
        sessionId: 'session-7',
        botId: 'scout',
        gatewayKey: 'gw-1',
      }),
    ).toEqual({ kind: 'reply', sessionId: 'session-7', botId: 'scout', gatewayKey: 'gw-1' });
  });

  test('a question tap without a Bot or session falls back to Activity', () => {
    expect(routeForTap({ kind: 'question', questionId: 'q-1', sessionId: 'session-7' })).toBeNull();
    expect(routeForTap({ kind: 'question', questionId: 'q-1', botId: 'scout' })).toBeNull();
    expect(
      routeForTap({ kind: 'question', questionId: 'q-1', sessionId: '', botId: 'scout' }),
    ).toBeNull();
  });

  test('a weekly report notice routes on its own kind, and carries no id', () => {
    // D3 Build 4: the weekly notice's tap opens the scorecard surface, which
    // computes when it opens — so the destination takes no argument and the
    // payload is only its kind.
    expect(routeForTap(weeklyReportNoticeData())).toEqual({ kind: 'weekly-report' });
  });

  test('a weekly report payload that later carries real figures still routes by kind', () => {
    // D3: when Solution A ships, the Gate can send the week's real numbers in
    // this payload (the A5 payload-shape rule). The kind is the contract that
    // decides the route; extra keys ride along unread.
    expect(
      routeForTap({ kind: WEEKLY_REPORT_NOTICE_DATA_KIND, runs: 12, spendUsd: 3.5 }),
    ).toEqual({ kind: 'weekly-report' });
  });

  test('a payload with no kind is unrecognized — the Activity fallback', () => {
    expect(routeForTap(undefined)).toBeNull();
    expect(routeForTap(null)).toBeNull();
    expect(routeForTap({})).toBeNull();
    expect(routeForTap('routine-due')).toBeNull();
    expect(routeForTap(42)).toBeNull();
  });

  test('a gateway-down notice is not a tap route', () => {
    // The down notice carries its own kind; a tap on it must not be routed
    // as a run or a routine just because it has a payload.
    expect(routeForTap({ kind: 'gateway-down', gatewayKey: 'gw-1' })).toBeNull();
  });

  test('a Gate automation names its result, and one without an id is unrecognized', () => {
    expect(routeForTap({ kind: 'automation', runId: 'run-9' })).toEqual({ kind: 'automation', runId: 'run-9' });
    expect(routeForTap({ kind: 'automation' })).toBeNull();
    expect(routeForTap({ kind: 'automation', runId: '' })).toBeNull();
  });

  test('an approval payload routes to the run awaiting the decision', () => {
    // The exact payload both producers post — the local notice (local.ts)
    // and the Gate relay (push-notifier.mjs): kind + runId, with the gateway
    // key riding along unread. The route needs only the run, like a run notice.
    expect(
      routeForTap({ kind: APPROVAL_NOTICE_DATA_KIND, runId: 'run-7', gatewayKey: 'gw-1' }),
    ).toEqual({ kind: 'approval', runId: 'run-7' });
  });

  test('a half-shaped approval payload is not routed', () => {
    // Same rule as every other kind: an approval that names no run cannot open
    // the run awaiting it, so it is unrecognized rather than a half-route.
    expect(routeForTap({ kind: APPROVAL_NOTICE_DATA_KIND })).toBeNull();
    expect(routeForTap({ kind: APPROVAL_NOTICE_DATA_KIND, runId: '' })).toBeNull();
    expect(routeForTap({ kind: APPROVAL_NOTICE_DATA_KIND, runId: 7 })).toBeNull();
    expect(routeForTap({ kind: 'nonsense', runId: 'run-7' })).toBeNull();
  });

  test('a kind whose ids are missing is unrecognized, not a half-route', () => {
    expect(routeForTap({ kind: ROUTINE_NOTICE_DATA_KIND, jobId: 'job-1' })).toBeNull();
    expect(routeForTap({ kind: ROUTINE_NOTICE_DATA_KIND, botId: 'scout' })).toBeNull();
    expect(routeForTap({ kind: ROUTINE_NOTICE_DATA_KIND, jobId: '', botId: 'scout' })).toBeNull();
    expect(routeForTap({ kind: ROUTINE_NOTICE_DATA_KIND, jobId: 3, botId: 'scout' })).toBeNull();
    expect(routeForTap({ kind: RUN_NOTICE_DATA_KIND })).toBeNull();
    expect(routeForTap({ kind: RUN_NOTICE_DATA_KIND, runId: '' })).toBeNull();
    expect(routeForTap({ kind: RUN_NOTICE_DATA_KIND, runId: 7 })).toBeNull();
  });
});

describe('NotificationRouter', () => {
  test('routes on the response payload rather than on every tap alike', () => {
    const src = between(layout(), 'function NotificationRouter', 'function GatewayDeepLinkRouter');
    expect(src).toContain('response.notification.request.content.data');
    expect(src).toContain('routeForTap');
  });

  test('a routine tap opens Chat; an unrecognized tap stays on Activity', () => {
    const src = between(layout(), 'function NotificationRouter', 'function GatewayDeepLinkRouter');
    expect(src).toContain("route?.kind === 'routine'");
    expect(src).toContain("'/chat'");
    expect(src).toContain("'/activity'");
  });

  test('a weekly report tap opens Bots, not Chat', () => {
    const src = between(layout(), 'function NotificationRouter', 'function GatewayDeepLinkRouter');
    // The scorecards moved into a Bot's sheet. The notice opens Bots, where
    // that sheet lives, and does not open Chat.
    expect(src).toContain("if (route?.kind === 'weekly-report') return '/bots';");
    expect(src).not.toContain("return '/runs'");
  });

  test('an approval tap opens Activity, and only a run asks Activity to open it', () => {
    const src = between(layout(), 'function NotificationRouter', 'function GatewayDeepLinkRouter');
    // The decision waits on Activity, where anything without its own page goes.
    expect(src).toMatch(/if \(route\?\.kind === 'weekly-report'\) return '\/bots';\s*return '\/activity';/);
    expect(src).toContain("return route?.kind === 'run' ? { runId: route.runId } : null;");
  });

  test('a Gate automation opens that result, and a Hermes run is left to Activity', () => {
    const src = between(layout(), 'function NotificationRouter', 'function GatewayDeepLinkRouter');
    expect(src).toContain("if (route?.kind === 'automation') {");
    expect(src).toContain("return { pathname: '/routines/run/[runId]', params: { runId: route.runId }, pc: route.gatewayKey };");
    expect(src).not.toContain("if (route?.kind === 'run') return");
  });

  test('the launch tap is still read once and retired before it can route twice', () => {
    const src = between(layout(), 'function NotificationRouter', 'function GatewayDeepLinkRouter');
    expect(src).toContain('launchReadRef.current');
    expect(src).toContain('isLaunchReplay(');
  });

  test('the deep-link router keeps its add / gateway/add handling', () => {
    const src = between(layout(), 'function GatewayDeepLinkRouter', 'export default function RootLayout');
    // Both spellings are `deepLinkTarget`'s own cases now (that suite reads
    // `add` and `gateway/add`); the router still hands the link's path and
    // query to the fold and pushes that target's params to the same sheet.
    expect(src).toContain('linkUrlTarget(url, parsed)');
    expect(src).toContain("pathname: '/gateway/add'");
    expect(src).toContain('params: target.params');
  });
});

describe('a finished model reply opens the conversation it is about', () => {
  const routerSource = () =>
    between(layout(), 'function NotificationRouter', 'function GatewayDeepLinkRouter');

  const listener = () =>
    between(
      routerSource(),
      'addNotificationResponseReceivedListener',
      'return () => subscription.remove()',
    );

  test('a reply tap opens Chat, not Activity', () => {
    const src = routerSource();

    // The reply route exists to land in its conversation, and a conversation
    // lives on Chat — so a reply joins the routine route as a Chat destination
    // instead of the Activity fallback that used to swallow it.
    expect(src).toContain("route?.kind === 'reply'");
    expect(src).toContain(
      "if (route?.kind === 'routine' || route?.kind === 'reply') return '/chat';",
    );
  });

  test('only a reply route becomes a session open', () => {
    const src = routerSource();

    // The destination drops the id — Chat is one tab — so the session rides
    // beside it. A routine, a run, a weekly report and an unrecognized payload
    // all ask for no open at all.
    expect(src).toContain("route?.kind === 'reply' ? route : null");
  });

  test('reply taps use the gateway-aware session opener', () => {
    const src = listener();

    expect(src).toContain('if (replySession) void applyReplyTap(replySession)');
    expect(src).toContain(
      'const replySession = replySessionFor(response.notification.request.content.data)',
    );
  });

  test('the open is validated by session.get, and a miss is named, never thrown', () => {
    const src = routerSource();

    // The proven open-by-id pairing: validate through `session.get` before
    // switching, because a push-delivered id can be stale. A rejected read
    // surfaces the same failure copy the thread sheet posts, as a local notice
    // rather than a throw or a silent no-op.
    expect(src).toContain('openSessionById(gatewayStateRef.current.gatewayRequest, sessionId)');
    expect(src).toContain('if (!result.ok)');
    expect(src).toContain('openSessionByIdFailureText(sessionId, result.error)');
    expect(src).toContain('void notifySessionOpenFailed(');
    expect(src).toContain('replySessionRef.current = (reply: ReplyTap) =>');
  });

  test('a reply tap that launched the app keeps its open across the bootstrap wait', () => {
    const src = routerSource();

    // Held in the same slot the destination is, for the same reason the run
    // focus is: a reply notice is usually tapped from a cold start.
    expect(src).toContain('pendingReplySessionRef.current = replyTapFromLaunch(launch) ?? replySessionFor(');
    expect(src).toContain('const replySession = pendingReplySessionRef.current');
    expect(src).toContain('pendingReplySessionRef.current = null');
    // Both call sites apply it the same way — the launch-replay path behaves
    // identically to the live listener path.
    expect((src.match(/if \(replySession\) void applyReplyTap\(replySession\);/g) ?? []).length).toBe(2);
  });

  test('the session open reaches the tab through a ref, so the listener is registered once', () => {
    const src = routerSource();

    expect(src).toContain('replySessionRef.current = (reply: ReplyTap) =>');
    const listenerEnd = src.slice(src.indexOf('addNotificationResponseReceivedListener'));
    expect(listenerEnd).toContain('}, [router, isBootstrapped]);');
  });

  test('routine and run routing are unchanged', () => {
    const src = routerSource();

    expect(src).toContain("route?.kind === 'routine'");
    expect(src).toContain("return route?.kind === 'run' ? { runId: route.runId } : null;");
    expect(src).toContain('if (runFocus) runFocusRef.current?.(runFocus);');
  });
});

test('each notice opens its page on the PC that sent it', () => {
  for (const kind of ['hermes', 'routines'] as const) {
    expect(routeForTap({ kind, gatewayKey: 'pc-a' })).toEqual({ kind, gatewayKey: 'pc-a' });
  }
  expect(routeForTap({ kind: 'routine-alert', routine: 'backend:hermes:job', gatewayKey: 'pc-b' })).toEqual({ kind: 'routine-alert', routine: 'backend:hermes:job', gatewayKey: 'pc-b' });
});
test('half a payload opens Activity', () => {
  expect(routeForTap({ kind: 'routine-alert', gatewayKey: 'pc' })).toBeNull();
  expect(routeForTap({ kind: 'routine-alert', routine: 'backend:job' })).toBeNull();
});

test('a routine deleted since opens Routines and says so', () => {
  const feed = { generatedAt: '2026-12-26T12:00:00Z', backends: [{ id: 'hermes', label: 'Hermes', status: 'complete' as const }], routines: [] };
  expect(routineAlertDestination('backend:hermes:job', 'pc', feed)).toEqual({
    pathname: '/routines', params: { warning: 'This routine is no longer on this PC.', pc: 'pc' },
  });
  expect(routineAlertDestination('backend:hermes:job', 'pc', { ...feed, backends: [{ ...feed.backends[0], status: 'partial' }] })).toEqual({
    pathname: '/routines/[id]', params: { id: 'backend:hermes:job', alert: '1', pc: 'pc' },
  });
});
