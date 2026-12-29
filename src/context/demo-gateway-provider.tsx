import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  GatewayValueProvider,
  type ChatSurfaceContextValue,
  type GatewayContextValue,
} from '@/context/gateway-provider';
import {
  SHOWCASE_APPROVALS,
  SHOWCASE_BOTS,
  SHOWCASE_GATEWAY,
  SHOWCASE_GROUP_HISTORY,
  SHOWCASE_GROUPS,
  SHOWCASE_MODELS,
  SHOWCASE_REPLIES,
  SHOWCASE_RUNS,
  SHOWCASE_SESSIONS,
  SHOWCASE_TRANSCRIPTS,
} from '@/lib/demo/showcase-fleet';
import type { BotGroupRoom } from '@/lib/gateway/groups';
import { GatewayHttpError } from '@/lib/gateway/errors';
import type { ChatMessage, GatewayCapabilities, GatewayHelloOk } from '@/lib/gateway/types';
import { registerCrestFleet } from '@/lib/bot-avatar';
import { GATEWAY_COMMANDS, buildCapabilitySnapshot } from '@/lib/gateway/dashboard';

type Value = GatewayContextValue;

const HELLO: GatewayHelloOk = {
  type: 'hello-ok',
  protocol: 3,
  server: { version: 'showcase' },
  auth: { role: 'operator', scopes: ['operator.read', 'operator.write', 'operator.admin'] },
};

const CAPABILITIES: GatewayCapabilities = {
  object: 'capabilities',
  platform: 'versutus-gate',
  model: SHOWCASE_GATEWAY.model ?? '',
  auth: { type: 'bearer', required: true },
  runtime: { mode: 'gate', tool_execution: 'server', split_runtime: false, description: 'Showcase' },
  features: {
    chat: true,
    runs: true,
    sessions: true,
    approvals: true,
    models: true,
    skills: true,
    tools: true,
    cron: true,
    providers: true,
    environments: true,
  },
  endpoints: {},
};

/** Read once when the showcase loads: the fleet's capabilities never change. */
const CAPABILITY_SNAPSHOT = buildCapabilitySnapshot(
  'connected',
  HELLO,
  GATEWAY_COMMANDS,
  Date.now(),
  CAPABILITIES,
);

/**
 * The Hermes profile's skills catalogue: what a Gate's GET /v1/skills reports
 * per entry, `{ name, description, category }`. A bare `{}` is a failed read in
 * `skills.ts` — not an empty catalogue — so answering `{}` made the showcase
 * Skills screen claim it could not read skills (VS-208).
 */
const SKILL_DATA = [
  {
    name: 'daily-brief',
    description: 'Summarise the sessions, runs and approvals since the last brief.',
    category: 'Briefing',
  },
  {
    name: 'release-notes',
    description: 'Draft the changelog for a version from its merged pull requests.',
    category: 'Writing',
  },
  {
    name: 'repo-audit',
    description: 'Walk a repository for stale TODOs, failing jobs and unused exports.',
    category: 'Engineering',
  },
];

const idle = () => undefined;
const settle = async () => undefined;

/** Words a reply streams in, a few at a time, so the stream reads live. */
function chunks(text: string): string[] {
  return text.match(/\S+\s*/g) ?? [text];
}

/**
 * The showcase room a group mutator answers for: the one with this id, so the
 * sheet fed back with it keeps its own roster. An unknown id falls back to the
 * first room, still under the id it was asked with.
 */
function showcaseRoom(rooms: BotGroupRoom[], groupId: string): BotGroupRoom {
  const found = rooms.find((group) => group.id === groupId) ?? rooms[0] ?? SHOWCASE_GROUPS[0];
  return { ...found, id: groupId };
}

/**
 * The reply a group round gets in the showcase: one of the room's own members
 * answers, never a Bot outside its roster, and the words carry the submitted
 * text so a changed message reads differently. A mention that names a current
 * member wins; otherwise the first routable member speaks. Exactly one Bot
 * answers, as in the shipped single-reply demo.
 */
function showcaseGroupReply(
  rooms: BotGroupRoom[],
  groupId: string,
  input: { text: string; mentionedIds?: string[] },
): { replies: { botId: string; text: string }[] } {
  const room = showcaseRoom(rooms, groupId);
  const mentioned = (input.mentionedIds ?? []).find((id) => room.memberIds.includes(id));
  const speakerId =
    mentioned ??
    room.memberIds.find((id) => SHOWCASE_BOTS.find((bot) => bot.id === id)?.routable) ??
    room.memberIds[0];
  if (!speakerId) return { replies: [] };
  const speaker = SHOWCASE_BOTS.find((bot) => bot.id === speakerId);
  const name = speaker?.displayName ?? speakerId;
  const prompt = input.text.trim();
  const response = SHOWCASE_REPLIES[speakerId] ?? `${name} here — noted, I'll take that for the room.`;
  return {
    replies: [{ botId: speakerId, text: prompt ? `"${prompt}" — ${response}` : response }],
  };
}

/**
 * The gateway value for the showcase fleet (`showcase-mode.ts`). Reads answer
 * from `showcase-fleet.ts`; a send streams a canned reply so the streaming
 * signal, the composer's Stop and the transcript's rise-in can all be judged.
 * Nothing here opens a socket or touches storage.
 */
export function DemoGatewayProvider({ children }: { children: React.ReactNode }) {
  const [selectedBotId, setSelectedBotId] = useState<string | undefined>(undefined);
  const [transcripts, setTranscripts] = useState<Record<string, ChatMessage[]>>(SHOWCASE_TRANSCRIPTS);
  const [streamingByThread, setStreamingByThread] = useState<Record<string, string>>({});
  const [requestedSurface, setRequestedSurface] = useState<Value['requestedSurface']>(null);
  const [modelPicker, setModelPicker] = useState<Value['modelPicker']>({ visible: false, mode: 'default' });
  const [sessionSelector, setSessionSelector] = useState({ visible: false });
  const [currentSessionId, setCurrentSessionId] = useState<string | undefined>('s-brief');
  const streams = useRef<
    Record<
      string,
      {
        replyId: string;
        timer: ReturnType<typeof setInterval> | null;
        beat: ReturnType<typeof setTimeout> | null;
      }
    >
  >({});
  // Group writes land in this ref so a round sent right after create, leave or
  // add sees the roster the demo just showed; the read path hands back the same
  // copy. Clone the seeds so a mutator never edits the module's fleet data.
  const rooms = useRef<BotGroupRoom[]>(
    SHOWCASE_GROUPS.map((room) => ({ ...room, memberIds: [...room.memberIds] })),
  );
  const threadKey = selectedBotId ?? 'chat';

  useEffect(() => () => {
    for (const stream of Object.values(streams.current)) {
      if (stream.beat) clearTimeout(stream.beat);
      if (stream.timer) clearInterval(stream.timer);
    }
    streams.current = {};
  }, []);

  const finishStream = useCallback((key: string) => {
    const stream = streams.current[key];
    if (!stream) return;
    if (stream.beat) clearTimeout(stream.beat);
    if (stream.timer) clearInterval(stream.timer);
    delete streams.current[key];
    setStreamingByThread((active) => {
      const next = { ...active };
      delete next[key];
      return next;
    });
    setTranscripts((all) => {
      const list = all[key] ?? [];
      return {
        ...all,
        [key]: list.map((message) =>
          message.id === stream.replyId ? { ...message, streaming: false } : message,
        ),
      };
    });
  }, []);

  const sendChatInput = useCallback<Value['sendChatInput']>(
    async (text) => {
      const trimmed = text.trim();
      if (!trimmed) return 'empty';
      // The beat is as much "busy" as the interval. Keep that guard per
      // transcript so independent Bots can stream at the same time.
      const key = threadKey;
      if (streams.current[key]) return 'busy';
      const now = Date.now();
      const replyId = `showcase-reply-${now}`;
      const words = chunks(SHOWCASE_REPLIES[key] ?? SHOWCASE_REPLIES.chat);
      const stream = {
        replyId,
        timer: null as ReturnType<typeof setInterval> | null,
        beat: null as ReturnType<typeof setTimeout> | null,
      };
      streams.current[key] = stream;
      setTranscripts((all) => ({
        ...all,
        [key]: [
          ...(all[key] ?? []),
          { id: `showcase-user-${now}`, role: 'user', text: trimmed, timestamp: now },
          { id: replyId, role: 'assistant', text: '', timestamp: now + 1, streaming: true },
        ],
      }));
      setStreamingByThread((active) => ({ ...active, [key]: replyId }));
      let shown = 0;
      // Each Bot owns its beat and interval, so switching surfaces doesn't
      // transfer or cancel another Bot's pending response.
      stream.beat = setTimeout(() => {
        stream.beat = null;
        stream.timer = setInterval(() => {
          shown += 2;
          const body = words.slice(0, shown).join('');
          setTranscripts((all) => ({
            ...all,
            [key]: (all[key] ?? []).map((message) =>
              message.id === replyId ? { ...message, text: body } : message,
            ),
          }));
          if (shown >= words.length) finishStream(key);
        }, 70);
      }, 650);
      return 'sent';
    },
    [finishStream, threadKey],
  );

  const value = useMemo<Value>(
    () => ({
      gateways: [SHOWCASE_GATEWAY],
      activeGateway: SHOWCASE_GATEWAY,
      activeHello: HELLO,
      status: 'connected',
      authRefused: false,
      statusDetail: 'Connected to Atlas',
      connectionPhase: 'connected',
      probeMessage: '',
      lastError: null,
      clearLastError: idle,
      deviceId: 'showcase-device-7f3a9c',
      deviceIdState: 'ready',
      deviceIdError: null,
      reloadDeviceId: idle,
      pairingDetails: null,
      submitPairingCode: async () => ({ status: 'unreachable', reason: 'Pairing codes are unavailable in the showcase.' }),
      settings: { autoConnect: true, onboardingComplete: true, pcName: 'Atlas', voiceEngine: 'auto' },
      isBootstrapped: true,
      needsOnboarding: false,
      refreshGateways: settle,
      addGateway: async () => SHOWCASE_GATEWAY,
      replaceGatewayRoute: async () => SHOWCASE_GATEWAY,
      gatewayRequest: async <T,>(method: string, params?: Record<string, unknown>) => {
        if (method === 'sessions.list') return { sessions: SHOWCASE_SESSIONS } as T;
        if (method === 'bots.get') {
          const bot = SHOWCASE_BOTS.find((candidate) => candidate.id === params?.id);
          return { ...bot, soul: bot?.description ?? '' } as T;
        }
        if (method === 'voice.capabilities') {
          return {
            enabled: true,
            engines: {
              local: { state: 'ready' },
              codex: {
                state: 'unavailable',
                reason: 'Codex voice needs API-key auth; this showcase has no live provider.',
              },
            },
            usedToday: { localMinutes: 12 },
            lastError: null,
          } as T;
        }
        // A fresh envelope each read, so no caller can edit the shared
        // catalogue. skills.list reaches here from both the Bot Chat skills
        // effect and the `/skills` command's capability read.
        if (method === 'skills.list') {
          return { object: 'list', data: SKILL_DATA.map((skill) => ({ ...skill })) } as T;
        }
        return {} as T;
      },
      gatewayFetch: async () => {
        throw new Error('The showcase fleet has no live Gate.');
      },
      backends: [],
      activeManifest: null,
      selectedBackendId: undefined,
      selectBackend: idle,
      selectedBotId,
      listBots: async () => {
        registerCrestFleet(SHOWCASE_BOTS.map((bot) => bot.id));
        return SHOWCASE_BOTS;
      },
      routineRead: { jobs: [], status: 'ready', gatewayId: SHOWCASE_GATEWAY.id },
      canReadBotSessions: false,
      readBotSessions: async () => ({ sessions: [] }),
      createBot: async (input) => ({ id: input.name.toLowerCase(), displayName: input.name, routable: true }),
      updateBot: async (input) => SHOWCASE_BOTS.find((bot) => bot.id === input.id) ?? SHOWCASE_BOTS[0],
      hasBotManagement: true,
      hasGroupRooms: true,
      openBot: async (botId) => {
        setSelectedBotId(botId);
        return true;
      },
      openDirectChat: async () => {
        setSelectedBotId(undefined);
        return true;
      },
      clearBot: () => setSelectedBotId(undefined),
      requestedSurface,
      requestSurface: setRequestedSurface,
      clearRequestedSurface: () => setRequestedSurface(null),
      requestedComposerFocus: null,
      requestComposerFocus: idle,
      clearRequestedComposerFocus: idle,
      requestedComposeRequest: null,
      requestComposeRequest: idle,
      clearRequestedComposeRequest: idle,
      requestedRunFocus: null,
      requestRunFocus: idle,
      clearRequestedRunFocus: idle,
      botJobs: {
        list: async () => [],
        create: async (input) => ({ id: `job-${input.name}`, name: input.name }),
        run: settle,
        pause: settle,
        remove: settle,
        canUpdate: () => false,
        update: async () => {
          throw new Error('This demo does not edit routines.');
        },
      },
      cron: {
        available: false,
        list: async () => [],
        runs: async () => [],
        transcript: async () => [],
      },
      // The showcase folds the demo runs Activity's glance already holds into
      // the shape a Gate answers with, so Today renders for real on the web
      // demo instead of claiming a Gateway reported nothing. Routines stay
      // unavailable because the demo has no job store behind them.
      pcAlerts: {
        readPcNow: async () => { throw new GatewayHttpError('Not Found', 404); },
        readAlertSettings: async () => { throw new GatewayHttpError('Not Found', 404); },
        saveAlertSettings: async () => { throw new GatewayHttpError('Not Found', 404); },
        setAlertFinished: async () => { throw new GatewayHttpError('Not Found', 404); },
        setAlertAutoStart: async () => { throw new GatewayHttpError('Not Found', 404); },
        startHermes: async () => { throw new GatewayHttpError('Not Found', 404); },
        saveBrief: async () => { throw new GatewayHttpError('Not Found', 404); },
        readBrief: async () => { throw new GatewayHttpError('Not Found', 404); },
      },
      activityFeed: {
        readTurns: async () => [],
        readActivity: async ({ since: requestedSince }) => ({
          since: requestedSince,
          generatedAt: new Date().toISOString(),
          backends: [{ id: SHOWCASE_GATEWAY.id, label: SHOWCASE_GATEWAY.name, status: 'complete' }],
          items: SHOWCASE_RUNS.map((run) => ({
            id: run.id,
            backendId: SHOWCASE_GATEWAY.id,
            ...(run.botId ? { botId: run.botId } : {}),
            kind: 'run' as const,
            startedAt: new Date(run.startedAt).toISOString(),
            ...(run.finishedAt ? { finishedAt: new Date(run.finishedAt).toISOString() } : {}),
            status: run.status,
            title: run.prompt,
            metrics: {},
          })),
        }),
        readRoutines: async () => ({
          generatedAt: new Date().toISOString(),
          backends: [{ id: SHOWCASE_GATEWAY.id, label: SHOWCASE_GATEWAY.name, status: 'unavailable' }],
          routines: [],
        }),
        readUsage: async () => {
          throw new GatewayHttpError('Not Found', 404);
        },
        readUsageAlerts: async () => {
          throw new GatewayHttpError('Not Found', 404);
        },
        saveUsageAlerts: async () => {
          throw new GatewayHttpError('Not Found', 404);
        },
      },
      botGroups: {
        list: async () => rooms.current.map((room) => ({ ...room, memberIds: [...room.memberIds] })),
        create: async (input) => {
          const room: BotGroupRoom = {
            id: input.name.toLowerCase(),
            name: input.name,
            memberIds: [...input.memberIds],
          };
          rooms.current = [...rooms.current.filter((candidate) => candidate.id !== room.id), room];
          return room;
        },
        send: async (groupId, input) => showcaseGroupReply(rooms.current, groupId, input),
        history: async () => SHOWCASE_GROUP_HISTORY,
        rename: async (groupId, name) => {
          const room = { ...showcaseRoom(rooms.current, groupId), name };
          rooms.current = rooms.current.map((candidate) => (candidate.id === room.id ? room : candidate));
          return room;
        },
        leave: async (groupId, memberId) => {
          const current = showcaseRoom(rooms.current, groupId);
          const room = { ...current, memberIds: current.memberIds.filter((id) => id !== memberId) };
          rooms.current = rooms.current.map((candidate) => (candidate.id === room.id ? room : candidate));
          return room;
        },
        deleteGroup: async (groupId) => {
          rooms.current = rooms.current.filter((candidate) => candidate.id !== groupId);
          return { ok: true };
        },
        addMembers: async (groupId, memberIds) => {
          const current = showcaseRoom(rooms.current, groupId);
          // A member already in the room is not listed twice.
          const room = { ...current, memberIds: [...new Set([...current.memberIds, ...memberIds])] };
          rooms.current = rooms.current.map((candidate) => (candidate.id === room.id ? room : candidate));
          return room;
        },
      },
      runAgentCommand: async () => '',
      relatedWorkflows: [],
      dynamicCommands: [],
      deleteGateway: settle,
      renameGateway: settle,
      connectGateway: settle,
      disconnectGateway: idle,
      sendChatInput,
      stopStreaming: async () => finishStream(threadKey),
      // The showcase has nothing to line words up behind.
      gateHoldsTurns: () => false,
      lineUpMessage: () => false,
      sendWaitingNow: async () => undefined,
      removeWaitingMessage: () => undefined,
      reloadHistory: settle,
      setupFromPcAddress: async () => ({ kind: 'connected' }),
      retryAutoConnect: settle,
      autoRetry: null,
      setAutoConnect: settle,
      recentCommands: ['/status', '/models', '/run'],
      commandTranscripts: [],
      retryCommand: idle,
      cancelCommand: idle,
      capabilitySnapshot: CAPABILITY_SNAPSHOT,
      refreshCapabilities: idle,
      pendingConfirmation: null,
      confirmPendingAction: idle,
      cancelPendingConfirmation: idle,
      pendingRunApproval: null,
      resolveRunApproval: idle,
      pendingApprovals: SHOWCASE_APPROVALS,
      pendingApprovalsState: 'ready',
      pendingApprovalsError: null,
      refreshPendingApprovals: settle,
      pendingQuestions: [],
      refreshPendingQuestions: settle,
      answerQuestion: settle,
      declineQuestion: settle,
      decideApproval: settle,
      approvalBusy: null,
      tlsFingerprintChange: null,
      approveTlsFingerprintChange: settle,
      rejectTlsFingerprintChange: idle,
      runTask: async () => ({ runId: 'showcase-run', status: 'complete' }),
      activityRuns: SHOWCASE_RUNS,
      activityRunsForActiveGateway: SHOWCASE_RUNS,
      stopActivityRun: idle,
      loadRunEvents: async () => [],
      modelPicker,
      openModelPicker: (mode, agentId) => setModelPicker({ visible: true, mode, agentId }),
      closeModelPicker: () => setModelPicker((picker) => ({ ...picker, visible: false })),
      selectModel: () => setModelPicker((picker) => ({ ...picker, visible: false })),
      clearModelLock: idle,
      chatModel: { effort: undefined, rows: async () => [], keep: async () => false, keepEffort: idle },
      modelCatalog: SHOWCASE_MODELS,
      modelCatalogError: undefined,
      modelCatalogLoaded: true,
      sessionSelector,
      openSessionSelector: () => setSessionSelector({ visible: true }),
      closeSessionSelector: () => setSessionSelector({ visible: false }),
      selectSession: (sessionId) => {
        setCurrentSessionId(sessionId);
        setSessionSelector({ visible: false });
      },
      sessionList: SHOWCASE_SESSIONS,
      sessionListError: undefined,
      sessionListLoaded: true,
      sessionListHasOlder: false,
      loadingOlderSessions: false,
      loadOlderSessions: settle,
      currentSessionId,
      historyLoading: false,
      // The showcase has one stable thread per surface, so there is nothing to
      // prepare and nothing to adopt.
      prepareCallSession: async () => currentSessionId,
      adoptThreadSession: () => undefined,
      resumeThreadSession: () => false,
      createNewSession: settle,
      deleteSessionById: async () => ({ ok: true }),
      readScopedSessions: async () => [],
      readWork: async () => null,
      copyChat: async (chat) => ({ ...chat, pinned: false, desk: undefined }),
      setFolderChats: async () => undefined,
      heldSend: null,
      clearHeldSend: () => undefined,
      continueAnyway: () => undefined,
      rememberedSessions: async () => undefined,
      deleteLocalMessage: (id) =>
        setTranscripts((all) => ({
          ...all,
          [threadKey]: (all[threadKey] ?? []).filter((message) => message.id !== id),
        })),
      hasMoreHistory: false,
      loadingEarlierHistory: false,
      loadEarlierMessages: settle,
    }),
    [
      currentSessionId,
      finishStream,
      modelPicker,
      requestedSurface,
      selectedBotId,
      sendChatInput,
      sessionSelector,
      threadKey,
    ],
  );

  const chat = useMemo<ChatSurfaceContextValue>(
    () => ({
      messages: transcripts[threadKey] ?? [],
      isSending: Boolean(streamingByThread[threadKey]),
      isCommandRunning: false,
    }),
    [streamingByThread, threadKey, transcripts],
  );

  return (
    <GatewayValueProvider value={value} chat={chat}>
      {children}
    </GatewayValueProvider>
  );
}
