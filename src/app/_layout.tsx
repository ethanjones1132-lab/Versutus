import '@/global.css';

import { fetch as expoFetch } from 'expo/fetch';

import * as Notifications from 'expo-notifications';
import * as Linking from 'expo-linking';
import Head from 'expo-router/head';
import { Stack, ThemeProvider, useRouter, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { NavigationBar } from 'expo-navigation-bar';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { AppBootstrap } from '@/components/app-bootstrap';
import { AppLockGate } from '@/components/app-lock-gate';
import { ConnectedToast } from '@/components/connected-toast';
import { ErrorFallback } from '@/components/error-fallback';
import { FontProvider } from '@/components/font-provider';
import { HandsfreeCallBanner } from '@/components/voice/handsfree-call-banner';
import { TlsFingerprintGuard } from '@/components/gateway/tls-fingerprint-guard';
import { StageSignalBridge } from '@/components/layout/stage-signal-bridge';
import { VersutusDarkTheme } from '@/constants/navigation-theme';
import {
  GatewayProvider as LiveGatewayProvider,
  useGateway,
  type SendChatInputOutcome,
} from '@/context/gateway-provider';
import { DemoGatewayProvider } from '@/context/demo-gateway-provider';
import { HandsfreeVoiceProvider } from '@/context/handsfree-voice-provider';
import { ToolsProvider } from '@/context/tools-provider';
import { BotRosterProvider } from '@/context/bot-roster-provider';
import { PcHealthProvider } from '@/context/pc-health-provider';
import { RoutinesProvider } from '@/context/routines-provider';
import { ShellProvider } from '@/context/shell-provider';
import { isShowcaseMode } from '@/lib/demo/showcase-mode';
import { useDemoMode } from '@/lib/demo/demo-mode';
import { DemoBanner } from '@/components/demo/demo-banner';
import { installGlobalFailureHandlers, recordFailure } from '@/lib/diagnostics/failure-log';
import type { ChatSurface } from '@/lib/gateway/bots';
import { linkUrlTarget } from '@/lib/gateway/deep-link';
import { openSessionById, openSessionByIdFailureText } from '@/lib/gateway/session-open-by-id';
import {
  dismissSharedText,
  listenForSharedText,
  sharedTextRequest,
} from '@/lib/gateway/share-intent';
import type { ConnectionStatus } from '@/lib/gateway/types';
import { installStreamingFetch } from '@/lib/net/streaming-fetch';
import { withRelay } from '@/lib/relay/registry';
import {
  approvalDecisionFor,
  approvalRefusalReason,
  decisionCanReachGateway,
  isApprovalActionFor,
} from '@/lib/notifications/approval-action';
import { applyLaunchApproval } from '@/lib/notifications/approval-response';
import { botReplyFromResponse, type BotReply } from '@/lib/notifications/bot-reply';
import {
  BOT_MESSAGE_REPLY_ACTION_ID,
  registerNotificationCategories,
} from '@/lib/notifications/categories';
import {
  isLaunchReplay,
  openReplyTap,
  readLaunchResponse,
  replyTapDestination,
  replyTapFromLaunch,
  type LaunchTap,
  type ReplyTap,
} from '@/lib/notifications/launch-response';
import {
  ensurePushChannels,
  installForegroundNotificationHandler,
  notifyApprovalDecided,
  notifyApprovalRefused,
  notifyBotReplyNotSent,
  notifySessionOpenFailed,
} from '@/lib/notifications/local';
import type { RunFocus } from '@/lib/notifications/run-focus';
import { routeForTap, routineAlertDestination } from '@/lib/notifications/tap-route';
import { parseRoutineFeed, type RoutineFeed } from '@/lib/gateway/activity-feed';

// React Native's global fetch cannot stream a response body, so SSE readers
// throw on device. Install the WinterCG implementation before any gateway
// client is constructed. See streaming-fetch.ts for why it is installed here
// rather than imported by the transport.
installStreamingFetch(expoFetch as unknown as typeof globalThis.fetch, withRelay);
// A Gate paired through the Versutus relay has a base URL under
// `.relay.versutus.invalid`; both fetches send those through the relay's
// encrypted channel and leave every other address alone (src/lib/relay).
globalThis.fetch = withRelay(globalThis.fetch.bind(globalThis));

// Installed at the same point, for the same reason: a failure before this
// line has nothing watching it. Without it an uncaught error in an event
// handler on a release build ends the app with no redbox and no record, and a
// rejected promise nobody catches is invisible for good. See failure-log.ts.
installGlobalFailureHandlers();

/**
 * The provider calls a quick reply needs, narrowed to the shape the reply path
 * uses so the listener can hold them in a ref.
 */
type BotReplySender = {
  openBot: (botId: string) => Promise<boolean>;
  sendChatInput: (
    text: string,
    destination?: { botId?: string; sessionId?: string },
  ) => Promise<SendChatInputOutcome>;
  requestSurface: (surface: ChatSurface) => void;
};

/**
 * Hand a reply typed on a bot-message notice to the ordinary chat send path —
 * never a second pipeline of its own.
 *
 * The reply belongs in that Bot's canonical Bot Chat (ADR 0012), so the Bot is
 * opened first: `openBot` resolves the Bot's pinned chat, creates it if it is
 * missing and makes it the session a send goes to. The open is skipped while
 * the connection is not `connected` — it is a gateway read that could only
 * fail, and its failure path reports a gateway error about a gateway that is
 * merely offline.
 *
 * The text goes to `sendChatInput` either way, because that call's own
 * pre-flight guard is what parks an unsendable reply in the durable offline
 * outbox and answers 'queued' — the same route a composer send takes, so the
 * reply is re-surfaced and flushed after a reload exactly like any other queued
 * chat. That outcome is what the follow-up notice reports.
 *
 * The destination rides with the words: the reply's Bot and the session the
 * notice was about are handed to `sendChatInput`, so a reply parked in the
 * outbox is still a reply for that Bot Chat — the flush opens it before the
 * text moves, instead of sending into whatever thread is current by then.
 *
 * A reply whose Bot Chat could not be opened is NOT sent: `sendChatInput` would
 * fall back to whichever session the client still held, putting the operator's
 * words in a conversation they did not choose. Nothing is sent, and the notice
 * says only that. `openBot` answers whether it opened, so the gate below reads
 * the ANSWER rather than the absence of a throw: a gateway whose client cannot
 * scope Bots refuses the open instead of failing it, and that refusal means
 * nothing was opened just as surely as a thrown error does.
 *
 * Opening the Bot Chat reloads the transcript the chat context shares, but the
 * screen showing it keeps its own record of which surface is up — its header,
 * its panes and its backends picker all read that state. So the screen is asked
 * to move to that Bot Chat once the open has landed; a reply that never opened
 * one asks for nothing, since then nothing on screen has changed.
 */
async function deliverBotReply(
  reply: BotReply,
  sender: BotReplySender,
  status: ConnectionStatus,
): Promise<void> {
  if (decisionCanReachGateway(status)) {
    let opened = false;
    try {
      opened = await sender.openBot(reply.botId);
    } catch {
      // A throw is a failed open; the notice below says only that nothing was
      // sent, and never that the words reached the Bot.
      opened = false;
    }
    if (!opened) {
      void notifyBotReplyNotSent('bot-chat-unavailable');
      return;
    }
    sender.requestSurface({ kind: 'bot', botId: reply.botId });
  }
  const outcome = await sender.sendChatInput(reply.text, {
    botId: reply.botId,
    sessionId: reply.sessionId,
  });
  if (outcome === 'queued') void notifyBotReplyNotSent('queued');
}

async function readRoutineFeed(
  read: (path: string) => Promise<{ ok: boolean; json(): Promise<unknown> }>,
): Promise<RoutineFeed | undefined> {
  try {
    const answer = await read('/v1/routines');
    return answer.ok ? parseRoutineFeed(await answer.json()) : undefined;
  } catch {
    // The routine's own page reads it again when the PC answers.
    return undefined;
  }
}

export function NotificationRouter() {
  const router = useRouter();
  const {
    isBootstrapped,
    gateways,
    activeGateway,
    connectGateway,
    pendingRunApproval,
    resolveRunApproval,
    status,
    openBot,
    sendChatInput,
    requestSurface,
    requestRunFocus,
    gatewayRequest,
    gatewayFetch,
  } = useGateway();
  const gatewayStateRef = useRef({ gateways, activeGateway, connectGateway, gatewayRequest, gatewayFetch });
  useEffect(() => {
    gatewayStateRef.current = { gateways, activeGateway, connectGateway, gatewayRequest, gatewayFetch };
  }, [gateways, activeGateway, connectGateway, gatewayRequest, gatewayFetch]);
  // The launch tap is read once, and its route is held until bootstrap has
  // mounted the Stack: navigating any earlier loses to the boot overlay's
  // first-run redirect (the wait GatewayDeepLinkRouter already does). A tap
  // delivered to the live listener during that same window is held here too.
  const launchReadRef = useRef(false);
  type TapTarget =
    | '/chat'
    | '/activity'
    | '/routines'
    | '/bots'
    | { pathname: '/terminal'; params: { run: string; pc?: string } }
    | { pathname: '/routines/run/[runId]'; params: { runId: string }; pc?: string }
    | { pathname: '/usage'; pc?: string }
    | { pathname: '/brief'; pc?: string; alert: true }
    | { pathname: '/chat' | '/routines'; pc?: string; alert: true }
    | { pathname: '/routines/[id]'; params: { id: string; alert: string; pc?: string }; pc?: string; alert: true };
  const pendingTapRef = useRef<TapTarget | null>(null);
  // The run a held tap named, applied with the held destination. A run notice
  // is usually tapped from a cold start, and a focus dropped on the way through
  // the bootstrap wait is the mis-landing this router exists to prevent.
  const pendingRunFocusRef = useRef<RunFocus | null>(null);
  // The session a held reply tap named, applied with the held destination for
  // the same reason the run focus is: a reply notice is usually tapped from a
  // cold start, and the exact conversation it is about is the whole point of
  // the route — an open dropped on the way through the bootstrap wait leaves
  // the operator on Chat but in the wrong thread.
  const pendingReplySessionRef = useRef<ReplyTap | null>(null);
  // The launch tap's identifier while its replay window is open, so the same
  // tap arriving at the live listener cannot route a second time.
  const launchTapRef = useRef<LaunchTap | null>(null);
  // The approval pending right now, for the Approve / Deny buttons: only a run
  // this app initiated can be approved (CONTEXT.md), and the listener below is
  // registered once, so it reads this ref instead of closing over an approval
  // that has already been decided.
  const approvalRef = useRef<{
    runId: string;
    requestKey?: string;
    resolve: (approved: boolean) => void;
  } | null>(null);

  useEffect(() => {
    approvalRef.current = pendingRunApproval
      ? { runId: pendingRunApproval.runId, requestKey: pendingRunApproval.requestKey, resolve: resolveRunApproval }
      : null;
  }, [pendingRunApproval, resolveRunApproval]);

  // The live connection status, for the same reason the approval is mirrored:
  // a decision can only reach its run while the connection is up, and the
  // listener's deps must stay [router, isBootstrapped] so a status flip never
  // re-registers it (and never re-runs the held-tap apply below).
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  // The Bot Chat send path a quick reply reuses, mirrored for the same reason
  // the approval and the status are: the listener below is registered once, and
  // `openBot` / `sendChatInput` are rebuilt whenever the gateway or session
  // scope changes — putting them in the listener's deps would re-register it
  // (and re-run the held-tap apply) on every one of those changes.
  const replySenderRef = useRef<BotReplySender | null>(null);
  useEffect(() => {
    replySenderRef.current = { openBot, sendChatInput, requestSurface };
  }, [openBot, sendChatInput, requestSurface]);

  // The run-focus request, mirrored for the same reason the reply sender is:
  // the listener below is registered once, and `requestRunFocus` must not join
  // its deps.
  const runFocusRef = useRef<((focus: RunFocus) => void) | null>(null);
  useEffect(() => {
    runFocusRef.current = requestRunFocus;
  }, [requestRunFocus]);

  // The session open a reply tap asks for, mirrored for the same reason the run
  // focus is: the listener below is registered once, and `gatewayRequest` must
  // not join its deps. Unlike a run focus — a context setter — this one has to
  // open the conversation, so it runs the proven open-by-id pairing (the thread
  // sheet's "Open by id" row): `openSessionById` validates through `session.get`
  // before switching, which matters because a push-delivered id can be stale by
  // the time it is tapped. A miss is named, never swallowed.
  const replySessionRef = useRef<((reply: ReplyTap) => Promise<'opened' | 'unknown-gateway'>) | null>(null);
  useEffect(() => {
    replySessionRef.current = (reply: ReplyTap) => {
      const state = gatewayStateRef.current;
      return openReplyTap(reply, {
        activeGatewayKey: state.activeGateway?.id ?? null,
        gatewayKeys: state.gateways.map((gateway) => gateway.id),
        selectGateway: async (gatewayKey) => {
          const target = gatewayStateRef.current.gateways.find((gateway) => gateway.id === gatewayKey);
          if (target) await gatewayStateRef.current.connectGateway(target);
        },
        waitForActiveGateway: async (gatewayKey) => {
          // The provider can render its new active profile just after the
          // selection promise resolves; do not read the session through A.
          for (let attempt = 0; attempt < 500; attempt += 1) {
            if (gatewayStateRef.current.activeGateway?.id === gatewayKey) return;
            await new Promise<void>((resolve) => setTimeout(resolve, 10));
          }
          throw new Error('The notification gateway did not become active.');
        },
        openSession: (sessionId) => {
          void openSessionById(gatewayStateRef.current.gatewayRequest, sessionId).then((result) => {
            if (!result.ok) {
              void notifySessionOpenFailed(openSessionByIdFailureText(sessionId, result.error));
            }
          });
        },
      });
    };
  }, []);

  // The Approve / Deny buttons only exist once the category is registered, and
  // a notice may not reference a category the device has never seen — so this
  // runs at mount, ahead of any notice the provider can post.
  useEffect(() => {
    void registerNotificationCategories();
    void ensurePushChannels();
    installForegroundNotificationHandler();
  }, []);

  useEffect(() => {
    // Route on the payload's kind. A routine notice and a finished model reply
    // both open Chat. A Gate automation opens that result. A Hermes or CLI run
    // is not a Gate result, so it opens on Activity. An approval opens Activity,
    // where the decision waits. A weekly report opens Bots. Anything
    // unrecognized stays on Activity.
    const destinationFor = (data: unknown): TapTarget => {
      const route = routeForTap(data);
      if (route?.kind === 'button') {
        return { pathname: '/terminal', params: { run: route.runId, pc: route.gatewayKey } };
      }
      if (route?.kind === 'routine' || route?.kind === 'reply') return '/chat';
      if (route?.kind === 'automation') {
        return { pathname: '/routines/run/[runId]', params: { runId: route.runId }, pc: route.gatewayKey };
      }
      if (route?.kind === 'usage') return { pathname: '/usage', pc: route.gatewayKey };
      if (route?.kind === 'hermes') return { pathname: '/chat', pc: route.gatewayKey, alert: true };
      if (route?.kind === 'routines') return { pathname: '/routines', pc: route.gatewayKey, alert: true };
      if (route?.kind === 'brief') return { pathname: '/brief', pc: route.gatewayKey, alert: true };
      if (route?.kind === 'routine-alert') return {
        pathname: '/routines/[id]', params: { id: route.routine, alert: '1', pc: route.gatewayKey }, pc: route.gatewayKey, alert: true,
      };
      if (route?.kind === 'weekly-report') return '/bots';
      return '/activity';
    };

    // The run a notice named. Activity is one page with no route for a run, so
    // the run rides beside the destination and Activity opens it. An approval
    // waits at the top of that page, so it asks for nothing more.
    const runFocusFor = (data: unknown): RunFocus | null => {
      const route = routeForTap(data);
      return route?.kind === 'run' ? { runId: route.runId } : null;
    };

    // The session a reply payload named, if it named one. The destination above
    // drops the id for the same reason the run focus does — Chat is one tab —
    // and the session rides beside it instead: the tab opens that exact
    // conversation once it lands. A notice naming no session asks for no open
    // at all.
    const replySessionFor = (data: unknown): ReplyTap | null => {
      const route = routeForTap(data);
      return route?.kind === 'reply' ? route : null;
    };

    const applyReplyTap = async (reply: ReplyTap) => {
      try {
        const result = await replySessionRef.current?.(reply);
        router.navigate(replyTapDestination(result));
      } catch {
        router.navigate('/activity');
      }
    };

    // A result and a plan belong to the PC that sent the notice, so that PC is
    // opened first. One this phone no longer has stays on the current PC.
    const go = async (destination: TapTarget) => {
      if (typeof destination === 'string' || !('pc' in destination)) {
        router.navigate(destination);
        return;
      }
      const { pc, ...target } = destination;
      const state = gatewayStateRef.current;
      const other = pc && pc !== state.activeGateway?.id ? state.gateways.find((gateway) => gateway.id === pc) : undefined;
      if ('alert' in target) {
        if (pc && pc !== state.activeGateway?.id && !other) {
          router.navigate('/activity');
          return;
        }
        if (other) {
          try { await state.connectGateway(other); }
          catch { router.navigate('/activity'); return; }
          for (let attempt = 0; attempt < 500 && gatewayStateRef.current.activeGateway?.id !== pc; attempt += 1) {
            await new Promise<void>(resolve => setTimeout(resolve, 10));
          }
          if (gatewayStateRef.current.activeGateway?.id !== pc) { router.navigate('/activity'); return; }
        }
        if (target.pathname === '/chat') replySenderRef.current?.requestSurface({ kind: 'opening' });
        if (target.pathname === '/routines/[id]') {
          // The list only tells a deleted routine from one to open, so it gets a
          // moment. A slow or reconnecting PC must not swallow the tap.
          const feed = await Promise.race([
            readRoutineFeed(gatewayStateRef.current.gatewayFetch),
            new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), 1500)),
          ]);
          const now = gatewayStateRef.current.activeGateway?.id;
          if (pc && now !== pc) return;
          router.navigate(routineAlertDestination(target.params.id, now, feed));
        } else router.navigate(target.pathname);
        return;
      }
      if (other) await state.connectGateway(other).catch(() => {});
      router.navigate(target);
    };

    const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
      const identifier = response.notification.request.identifier;
      if (isLaunchReplay(launchTapRef.current, identifier)) {
        // The tap that launched the app, delivered a second time: one tap,
        // one route.
        launchTapRef.current = null;
        return;
      }
      // An Approve / Deny button decides the run from the banner: the action
      // identifier is the discriminator, the payload must name the approval
      // pending right now, and the connection must still be live so the
      // decision can reach the run. A decision that lands leaves the tap path
      // — the operator decided, so nothing else happens.
      const decision = approvalDecisionFor(response.actionIdentifier);
      const pendingApproval = approvalRef.current;
      if (
        decision &&
        pendingApproval &&
        decisionCanReachGateway(statusRef.current) &&
        isApprovalActionFor(response.notification.request.content.data, pendingApproval.runId, pendingApproval.requestKey)
      ) {
        pendingApproval.resolve(decision === 'approve');
        // The decision landed, so acknowledge it: the resolve above hands the
        // decision to the driver, which reports it to the gateway and carries
        // the run on (or stops it). The copy names the decision and what it
        // asks of the run, never a gateway verdict the app is not shown.
        void notifyApprovalDecided(decision);
        return;
      }
      if (decision) {
        // Fail closed, and say the true reason. A notice with nothing waiting
        // behind it is not a gateway problem — a decided notice sits in the
        // tray until it is cleared, and the payload may name a run this app is
        // no longer driving — so only a payload naming the run this app IS
        // driving gets the unreachable copy. Either way the approval stays
        // pending and the destination below opens the run still waiting on the
        // operator.
        const reason = approvalRefusalReason(
          statusRef.current,
          response.notification.request.content.data,
          pendingApproval?.runId ?? null,
          pendingApproval?.requestKey,
        );
        if (reason) void notifyApprovalRefused(reason);
      }
      // A reply typed into a bot-message notice is the operator's own text, and
      // it goes to the same send path the chat composer uses. The action
      // identifier says it is a reply; the payload and the typed text have to
      // name a Bot (botReplyFromResponse), or there is nothing to send and the
      // tap's destination below is all that is left to do.
      if (response.actionIdentifier === BOT_MESSAGE_REPLY_ACTION_ID) {
        const reply = botReplyFromResponse(
          response.notification.request.content.data,
          response.userText,
        );
        const sender = replySenderRef.current;
        if (reply && sender) {
          void deliverBotReply(reply, sender, statusRef.current);
          return;
        }
      }
      const destination = destinationFor(response.notification.request.content.data);
      const runFocus = runFocusFor(response.notification.request.content.data);
      const replySession = replySessionFor(response.notification.request.content.data);
      if (!isBootstrapped) {
        // Boot overlay: the Stack is not mounted yet, so navigating now
        // loses to the first-run redirect. Hold the destination in the same
        // slot the launch tap uses; the run and the reply session below route
        // it once the Stack is up.
        pendingTapRef.current = destination;
        pendingRunFocusRef.current = runFocus;
        pendingReplySessionRef.current = replySession;
        return;
      }
      if (replySession) void applyReplyTap(replySession);
      else void go(destination);
      // The tab may be filtered to a Bot the notice's run does not belong to,
      // so the filter is dropped. The tab applies the request and clears it.
      if (runFocus) runFocusRef.current?.(runFocus);
      // A reply notice names the conversation it is about, so that exact
      // session is opened once Chat has landed. The open is validated first,
      // and a stale id is named instead of switching (replySessionRef).
    });

    // A tap that LAUNCHED the app is not replayed to a listener registered
    // during boot (Expo v57 notifications docs, "Responding to a notification
    // tap"), and a routine notice is usually tapped exactly that way, so the
    // launch response is read — once; the read retires it — and routed
    // through the same decision the live listener applies. The response carries
    // the ACTION too, and a decision must not be dropped just because its tap
    // started the process: applyLaunchApproval settles the approval the in-app
    // sheet would have settled. 'decided' means the tap already did its work,
    // so only the remaining cases hold a destination to route.
    if (!launchReadRef.current) {
      launchReadRef.current = true;
      const launch = readLaunchResponse();
      if (launch) {
        launchTapRef.current = {
          identifier: launch.notification.request.identifier,
          at: Date.now(),
        };
        const launchApproval = applyLaunchApproval(launch, {
          pending: approvalRef.current,
          status: statusRef.current,
          notifyDecided: notifyApprovalDecided,
          notifyRefused: notifyApprovalRefused,
        });
        if (launchApproval !== 'decided') {
          pendingTapRef.current = destinationFor(launch.notification.request.content.data);
          pendingRunFocusRef.current = runFocusFor(launch.notification.request.content.data);
          pendingReplySessionRef.current = replyTapFromLaunch(launch) ?? replySessionFor(
            launch.notification.request.content.data,
          );
        }
      }
    }

    // The one place a held tap is routed, whichever path held it: bootstrap
    // has mounted the Stack, so the destination now survives the boot
    // overlay's first-run redirect.
    if (isBootstrapped && pendingTapRef.current) {
      const destination = pendingTapRef.current;
      pendingTapRef.current = null;
      const runFocus = pendingRunFocusRef.current;
      pendingRunFocusRef.current = null;
      const replySession = pendingReplySessionRef.current;
      pendingReplySessionRef.current = null;
      if (replySession) void applyReplyTap(replySession);
      else void go(destination);
      if (runFocus) runFocusRef.current?.(runFocus);
    }

    return () => subscription.remove();
  }, [router, isBootstrapped]);
  return null;
}

function GatewayDeepLinkRouter() {
  const router = useRouter();
  const url = Linking.useURL();
  const { isBootstrapped, openBot, requestSurface, requestComposerFocus, requestComposeRequest, status } =
    useGateway();
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    // Wait for bootstrap before pushing: the Stack is not mounted until then,
    // and needsOnboarding has not settled — a cold-start deep link used to
    // race the boot overlay and lose to the first-run redirect.
    if (!isBootstrapped || !url || handledRef.current === url) return;
    const parsed = Linking.parse(url);
    const target = linkUrlTarget(url, parsed);
    if (!target) return;

    // A relay link pairs a new Gate, so like an add link it needs no
    // connection first (it is how the first connection is made).
    if (target.kind === 'relay') {
      handledRef.current = url;
      const pairing = target.params;
      router.push({ pathname: '/gateway/relay', params: pairing });
      return;
    }

    if (target.kind === 'add') {
      handledRef.current = url;
      router.push({ pathname: '/gateway/add', params: target.params });
      return;
    }

    // An activity link (the Home widget's routine-tally row is the one
    // producer today) lands the operator where the cron jobs live — the same
    // scheduled-work surface a routine notice routes a tap to, minus the
    // named run or reply a notice may carry. The link names nothing else, so
    // nothing else is asked for: no draft, no cursor, no thread open on top.
    if (target.kind === 'activity') {
      if (status !== 'connected') return;
      handledRef.current = url;
      router.navigate('/activity');
      return;
    }

    // A compose link (item 5's shared text) carries words rather than an open:
    // it brings the Chat tab up and hands the text to the screen, which is
    // where a thread's draft lives. Where the link names a Bot it opens that
    // Bot Chat first — the same open, the same landing and the same answered
    // refusal as a chat link, so a refused open asks for no draft instead of
    // leaving words waiting on a thread that never opened. Where it names none
    // the text belongs to whichever thread is already up, which is the screen's
    // call (`composeRequestApplies`) and not this router's.
    //
    // Shared content is untrusted input: what the link carries becomes a draft
    // the operator reviews, and nothing here sends it (FUTURE-ITEMS.md:193-194).
    if (target.kind === 'compose') {
      if (status !== 'connected') return;
      handledRef.current = url;
      router.navigate('/chat');
      if (!target.botId) {
        requestComposeRequest({ text: target.text });
        return;
      }
      const botId = target.botId;
      void openBot(botId)
        .then((opened) => {
          if (!opened) {
            requestSurface({ kind: 'opening' });
            return;
          }
          requestSurface({ kind: 'bot', botId });
          requestComposeRequest({ text: target.text, botId });
        })
        .catch(() => requestSurface({ kind: 'opening' }));
      return;
    }

    // Expo Router's /call landing handles the intent and its confirmation.
    if (target.kind === 'call') return;

    // The last target the fold answers is a chat link.

    // A Bot Chat link opens the way a roster tap opens one: the Chat tab is
    // brought up and the screen is asked for that Bot's surface, while
    // `openBot` resolves the Bot's canonical Bot Chat (ADR 0012) — the
    // provider reloads the transcript, but the surface on screen is the
    // screen's own state, so it has to be told. The open ANSWERS whether it
    // opened: a gateway whose client cannot scope Bots refuses instead of
    // failing, so the surface is asked for only on a landed open and a refusal
    // takes the roster — the operator reads the Bot list rather than a header
    // naming a thread that never opened.
    //
    // The link also asks for the cursor in that Bot Chat's composer (item 8).
    // It rides with the surface request, behind the same landed open, and the
    // screen decides where it can be honoured — a refused open asks for no
    // cursor, so nothing waits on a thread that never opened.
    //
    // The open is a gateway read, so it waits for the connection. A link that
    // lands while the connection is still coming up is NOT marked handled, so
    // it is answered once the gateway is there; a link that lands with no
    // gateway at all opens nothing, which leaves the boot overlay's first-run
    // redirect to decide where the operator lands.
    if (status !== 'connected') return;
    handledRef.current = url;
    router.navigate('/chat');
    void openBot(target.botId)
      .then((opened) => {
        if (!opened) {
          requestSurface({ kind: 'opening' });
          return;
        }
        requestSurface({ kind: 'bot', botId: target.botId });
        requestComposerFocus({ botId: target.botId });
      })
      .catch(() => requestSurface({ kind: 'opening' }));
  }, [router, url, isBootstrapped, status, openBot, requestSurface, requestComposerFocus, requestComposeRequest]);

  return null;
}

/**
 * A text shared into Versutus from another app (item 5's Android half). The
 * platform's share sheet hands this app a SEND intent, `expo-share-intent`
 * reads it, and this hands the words to the provider slot the compose link
 * already fills — the screen writes them into whatever thread is up, and
 * nothing here sends them (FUTURE-ITEMS.md:193-194).
 *
 * A share names no Bot, so there is no thread to open first: the words belong
 * to whichever thread the operator is already on, which is the screen's call
 * (`composeRequestApplies`). A share with no words — a file, an empty payload —
 * asks for no draft at all, and the request is what a surface elsewhere in the
 * app can take: with no gateway connected the operator is left where the boot
 * overlay's first-run redirect puts them, and the words wait on the provider
 * for the thread they end up on, exactly as a held compose link does.
 *
 * The listener goes up only once the gateway has bootstrapped, the same guard
 * the deep-link router keeps: a share that LAUNCHED the app is still held by
 * the platform, so it is read rather than raced against the boot overlay.
 */
function SharedTextRouter() {
  const router = useRouter();
  const { isBootstrapped, requestComposeRequest, status } = useGateway();

  useEffect(() => {
    if (!isBootstrapped) return;

    let stop: (() => void) | undefined;
    let cancelled = false;

    void listenForSharedText((payload) => {
      const request = sharedTextRequest(payload);
      if (!request) return;

      requestComposeRequest(request);
      // The share is forgotten the moment its words are handed over: the
      // platform holds the intent past handing it to us, and a second read
      // would put the same text in the draft twice.
      void dismissSharedText();
      if (status === 'connected') router.navigate('/chat');
    }).then((unlisten) => {
      // The effect can be torn down before the load answers — a status flip
      // re-runs it — and a listener that arrives after that must not outlive
      // the effect that asked for it.
      if (cancelled) {
        unlisten();
        return;
      }
      stop = unlisten;
    });

    return () => {
      cancelled = true;
      stop?.();
    };
  }, [router, isBootstrapped, status, requestComposeRequest]);

  return null;
}

// Dev web only: `?showcase=1` mounts the fixed showcase fleet in place of a
// live Gate, so the real screens can be reviewed without a connection.
const SHOWCASE = isShowcaseMode();

export default function RootLayout() {
  // "Try the demo" mounts the same fleet in any build, for a reviewer or a
  // tester with no PC. Swapping the provider remounts the tree under it, so no
  // live state leaks into the demo or back out of it.
  const demo = useDemoMode();
  const GatewayProvider = SHOWCASE || demo ? DemoGatewayProvider : LiveGatewayProvider;
  return (
    // GatewayProvider stays outside FontProvider on purpose: FontProvider
    // withholds its children until useFonts resolves, while the provider's
    // bootstrap effect (storage reads + auto-connect) must run during that
    // wait, not after it. The native splash still hides on font resolution
    // and AppBootstrap still gates the Stack on isBootstrapped.
    <GatewayProvider>
      <BotRosterProvider>
      <PcHealthProvider>
      <RoutinesProvider>
      {/* Above the screens, so leaving a page does not end the shell. */}
      <ShellProvider>
        <ToolsProvider>
        <HandsfreeVoiceProvider>
          <FontProvider>
            <ThemeProvider value={VersutusDarkTheme}>
               {/* Expo Router owns the document head during static rendering;
                   the +html fallback title is overwritten by this empty head
                   unless the route supplies one. */}
               <Head>
                 <title>Versutus</title>
                 <meta
                   name="description"
                   content="Versutus is a precise mobile console for a self-hosted AI agent gateway: chat, Bots, live runs, approvals, and voice."
                 />
                 <meta name="theme-color" content="#0A0A0B" />
               </Head>
               <StatusBar style="light" />
                <NavigationBar style="light" />
               <NotificationRouter />
               <GatewayDeepLinkRouter />
               <SharedTextRouter />
               <StageSignalBridge />
              <AppBootstrap>
                <View style={styles.root}>
                  {demo ? <DemoBanner /> : null}
                  <AnimatedSplashOverlay />
                  <AppLockGate>
                  <Stack
                    screenOptions={{
                      headerShown: false,
                      contentStyle: { backgroundColor: VersutusDarkTheme.colors.background },
                    }}>
                    <Stack.Screen name="(tabs)" />
                    <Stack.Screen
                      name="fleet"
                      options={{
                        // Fleet draws its own serif title and back control, like
                        // Runs and Spend; a native header above it duplicated the
                        // page name and left a hard seam over the ambient stage.
                        headerShown: false,
                        title: 'Fleet',
                      }}
                    />
                    <Stack.Screen
                      name="council"
                      options={{
                        // Same rule as Fleet: one title, drawn by the page.
                        headerShown: false,
                        title: 'Council',
                      }}
                    />
                    <Stack.Screen
                      name="runs"
                      options={{
                        // Runs draws its own serif title, like Activity.
                        headerShown: false,
                        title: 'Runs',
                      }}
                    />
                    <Stack.Screen name="chats" options={{ headerShown: false, title: 'Chats' }} />
                    <Stack.Screen name="onboarding" options={{ headerShown: false }} />
                    <Stack.Screen
                      name="gateway/add"
                      options={{
                        presentation: 'modal',
                        headerShown: true,
                        title: 'Add Gateway',
                        headerStyle: { backgroundColor: VersutusDarkTheme.colors.card },
                        headerTintColor: VersutusDarkTheme.colors.text,
                      }}
                    />
                    <Stack.Screen
                      name="gateway/relay"
                      options={{
                        presentation: 'modal',
                        // The page draws its own top; a swipe would leave without
                        // cancelling, so Cancel and back are the ways out.
                        headerShown: false,
                        gestureEnabled: false,
                        title: 'Pair with your PC',
                      }}
                    />
                    <Stack.Screen
                      name="gateway/settings"
                      options={{
                        presentation: 'modal',
                        // The page draws its own serif title in the lamp's light.
                        headerShown: false,
                        title: 'Settings',
                      }}
                    />
                    <Stack.Screen
                      name="gateway/spend"
                      options={{
                        presentation: 'modal',
                        // The page draws its own serif title in the lamp's light.
                        headerShown: false,
                        title: 'Usage',
                      }}
                    />
                    <Stack.Screen
                      name="gateway/setup"
                      options={{
                        presentation: 'modal',
                        // One title area: the page draws its own header, so the
                        // native modal header no longer repeats "Gate setup".
                        headerShown: false,
                      }}
                    />
                    <Stack.Screen
                      name="gateway/capabilities"
                      options={{
                        presentation: 'modal',
                        // Same rule: the page's compact header owns the title.
                        headerShown: false,
                      }}
                    />
                    <Stack.Screen
                      name="gateway/import"
                      options={{
                        presentation: 'modal',
                        headerShown: true,
                        title: 'Import Bot',
                        headerStyle: { backgroundColor: VersutusDarkTheme.colors.card },
                        headerTintColor: VersutusDarkTheme.colors.text,
                      }}
                    />
                    {__DEV__ ? <Stack.Screen name="dev" options={{ headerShown: false }} /> : null}
                  </Stack>
                  {/* Inside the gate so the lock's phase reaches it: the TLS
                      change prompt waits for the unlock instead of presenting
                      its Trust control over the cover. */}
                  <TlsFingerprintGuard />
                </AppLockGate>
                <HandsfreeCallBanner />
                <ConnectedToast />
              </View>
            </AppBootstrap>
            </ThemeProvider>
          </FontProvider>
        </HandsfreeVoiceProvider>
        </ToolsProvider>
      </ShellProvider>
      </RoutinesProvider>
      </PcHealthProvider>
      </BotRosterProvider>
    </GatewayProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});

/**
 * The boundary above the providers, which is the only place one can be.
 *
 * Expo Router wraps a route's own component in this export (`Try`), and for
 * the root layout that component is `RootLayout` itself — so this catches a
 * render error thrown by GatewayProvider, FontProvider or the voice provider,
 * not only by the Stack below them. The four `componentDidCatch` classes in
 * the app guard single canvases; nothing guarded this.
 *
 * The record is written from an effect rather than during render: the boundary
 * is already the thing that failed, and its own work must not be the reason a
 * retry fails again. `retry` is the router's own — it clears the error and
 * re-renders, which is the only recovery that can still be right.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    void recordFailure({
      kind: 'render',
      message: error?.message ?? 'An unknown render error stopped the app.',
      stack: error?.stack,
      fatal: true,
    });
  }, [error]);

  return <ErrorFallback error={error} retry={() => void retry()} />;
}
