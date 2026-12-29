/**
 * Everything a Bot or a group room opens over the page: its details, its form,
 * its look, and the sheets that make a new one. Chat and Bots each mount this
 * once and open a sheet through its handle, so both act on a Bot the same way.
 */
import { useCallback, useEffect, useImperativeHandle, useMemo, useState, type Ref } from 'react';

import { LookStudioSheet } from '@/components/avatar/look-studio-sheet';
import { BotDetailSheet } from '@/components/chat/bot-detail-sheet';
import { CreateGroupSheet } from '@/components/chat/create-group-sheet';
import { GroupRoomActionSheet } from '@/components/chat/group-room-action-sheet';
import { NewAgentSheet } from '@/components/chat/new-agent-sheet';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { durationWords, foldDay, minutesToday } from '@/lib/activity/day-spans';
import { fleetRoutineRead } from '@/lib/fleet/routine-read';
import { resolveDefaultBot } from '@/lib/gateway/bot-home';
import { saveDefaultBot, togglePin, useBotHome } from '@/lib/gateway/bot-home-store';
import { botRuntimes, runtimeForBot } from '@/lib/gateway/bot-runtimes';
import {
  applyBotSoulRead,
  botSoulReadFromUnknown,
  botToEditInput,
  buildBotUpdatePatch,
  EMPTY_BOT_SOUL,
  type BotSoulState,
  type PublicBot,
} from '@/lib/gateway/bots';
import { describeRoomError, type BotGroupRoom } from '@/lib/gateway/groups';
import { handoffShareAvailable, shareBotHandoff } from '@/lib/gateway/handoff-share';
import { catalogueRows } from '@/lib/gateway/model-rows';
import { scopeModelsToBackend } from '@/lib/gateway/model-selection';
import { shareRefusalCopy } from '@/lib/gateway/transcript-export';
import type { TurnMeta } from '@/lib/gateway/turns';
import { nextRoutineLine } from '@/lib/routines/next-for-bot';

type Handoff = Parameters<typeof shareBotHandoff>[0];

export type BotSheetsHandle = {
  newBot(): void;
  edit(bot: PublicBot): void;
  newGroup(): void;
  detail(bot: PublicBot): void;
  groupDetail(room: BotGroupRoom): void;
  look(bot: { id: string; name?: string }): void;
};

export type BotSheetsProps = {
  ref?: Ref<BotSheetsHandle>;
  onOpenBot: (botId: string) => void;
  onOpenGroup: (groupId: string) => void;
  /** What this screen has already read about a Bot, to travel with its export. */
  handoffExtras?: (botId: string) => Pick<Handoff, 'skills' | 'routines'> | undefined;
};

export function BotSheets({ ref, onOpenBot, onOpenGroup, handoffExtras }: BotSheetsProps) {
  const {
    activeGateway,
    status,
    gatewayRequest,
    backends,
    selectedBackendId,
    modelCatalog,
    createBot,
    updateBot,
    hasBotManagement,
    botGroups,
    routineRead,
    activityFeed,
    activityRunsForActiveGateway,
  } = useGateway();
  const { bots, inventoryLoaded, refresh, refreshGroups, applyRoom } = useBotRoster();
  const [newAgentVisible, setNewAgentVisible] = useState(false);
  const [newAgentBusy, setNewAgentBusy] = useState(false);
  const [newAgentError, setNewAgentError] = useState<string | undefined>();
  // The Bot being edited, if any — keys the shared agent sheet so its state resets per target.
  const [editingBot, setEditingBot] = useState<PublicBot | null>(null);
  // Long-press target on the roster: which Bot's detail sheet is open.
  const [detailBot, setDetailBot] = useState<PublicBot | null>(null);
  // The Bot last opened and when, so its sheet keeps its shape while it closes.
  const [opened, setOpened] = useState<{ bot: PublicBot; at: number; gatewayId?: string } | null>(null);
  const described = detailBot ?? opened?.bot;
  const gatewayId = activeGateway?.id;
  const home = useBotHome(gatewayId);
  const defaultId = resolveDefaultBot(home.defaultId, bots)?.id;
  // Why the last default or pin did not hold, for the Bot it was asked about.
  const [choice, setChoice] = useState<{ botId: string; notice: string } | null>(null);
  const makeDefault = async (botId: string) => {
    if (!gatewayId) return;
    const kept = await saveDefaultBot(gatewayId, botId);
    setChoice(kept ? null : { botId, notice: "This phone couldn't save your default Bot." });
  };
  const pinOrUnpin = async (botId: string) => {
    if (!gatewayId) return;
    const outcome = await togglePin(gatewayId, botId, bots.map((bot) => bot.id));
    setChoice(
      outcome === 'full'
        ? { botId, notice: 'You can pin four Bots. Unpin one first.' }
        : outcome === 'failed'
          ? { botId, notice: "This phone couldn't save your pins." }
          : null,
    );
  };
  // Another Gate's routines, or ones never read, say nothing about this Bot.
  const routines = fleetRoutineRead(routineRead, gatewayId);
  const next =
    opened && routines.status !== 'unreported'
      ? nextRoutineLine(routines.jobs, opened.bot.id, opened.at)
      : undefined;
  // The turns are read once per opening, and kept with the Bot and Gate asked.
  const [day, setDay] = useState<{ opening: typeof opened; turns: TurnMeta[] } | null>(null);
  useEffect(() => {
    if (!opened) return;
    let cancelled = false;
    void Promise.resolve(activityFeed?.readTurns())
      .then((turns) => {
        if (!cancelled && turns) setDay({ opening: opened, turns });
      })
      // A read that failed says nothing about the day.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [opened, activityFeed]);
  let today: string | undefined;
  if (opened && day && day.opening === opened && opened.gatewayId === gatewayId) {
    const marks = foldDay({
      now: opened.at,
      since: new Date(opened.at).setHours(0, 0, 0, 0),
      turns: day.turns,
      runs: activityRunsForActiveGateway ?? [],
      items: [],
      routines: [],
    });
    const minutes = minutesToday(marks, `bot:${opened.bot.id}`, opened.at);
    if (minutes > 0) today = `${durationWords(minutes)} from this phone`;
  }
  // The soul is read only when a Bot is actually opened - it is off the roster
  // payload on purpose (a soul can be long, the roster is re-read constantly).
  const [soulState, setSoulState] = useState<BotSoulState & { botId: string | null }>({
    botId: null,
    ...EMPTY_BOT_SOUL,
  });

  useEffect(() => {
    const openId = detailBot?.id ?? null;
    if (!openId || status !== 'connected') return;
    let cancelled = false;
    const fold = (read: Parameters<typeof applyBotSoulRead>[1]) => {
      if (cancelled) return;
      setSoulState((prev) => {
        const previous = prev.botId === openId ? prev : { botId: openId, ...EMPTY_BOT_SOUL };
        return { botId: openId, ...applyBotSoulRead(previous, read) };
      });
    };
    void gatewayRequest('bots.get', { id: openId })
      .then((payload) => fold(botSoulReadFromUnknown(payload)))
      .catch(() => fold({ ok: false }));
    return () => {
      cancelled = true;
    };
  }, [detailBot, status, gatewayRequest]);
  const handleSoulRetry = useCallback(() => {
    const openId = detailBot?.id ?? null;
    if (!openId || status !== 'connected') return;
    const target = openId;
    const fold = (read: Parameters<typeof applyBotSoulRead>[1]) => {
      setSoulState((prev) => {
        const previous = prev.botId === target ? prev : { botId: target, ...EMPTY_BOT_SOUL };
        return { botId: target, ...applyBotSoulRead(previous, read) };
      });
    };
    void gatewayRequest('bots.get', { id: target })
      .then((payload) => fold(botSoulReadFromUnknown(payload)))
      .catch(() => fold({ ok: false }));
  }, [detailBot, status, gatewayRequest]);
  // D6: whether this device can share an exported Bot handoff. A platform
  // without a share sheet draws no Export row.
  const [handoffShareReady, setHandoffShareReady] = useState(false);
  // A refused export is a line under the Export row, not a silent tap —
  // same family as the attach notice, but keyed to this share attempt.
  const [handoffShareNotice, setHandoffShareNotice] = useState<string | undefined>();
  useEffect(() => {
    let cancelled = false;
    void handoffShareAvailable().then((ready) => {
      if (!cancelled) setHandoffShareReady(ready);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // Long-press target on the roster: which room's action sheet is open.
  const [detailGroup, setDetailGroup] = useState<BotGroupRoom | null>(null);

  const [newGroupVisible, setNewGroupVisible] = useState(false);
  const [newGroupBusy, setNewGroupBusy] = useState(false);
  const [newGroupError, setNewGroupError] = useState<string | undefined>();
  // The Look studio: which Bot's form, face and colour are being chosen.
  const [lookBot, setLookBot] = useState<{ id: string; name?: string } | null>(null);

  // A sheet belongs to the Gate it was opened for: once another is in use it
  // closes, so nothing it holds is written there.
  const [sheetsGate, setSheetsGate] = useState(gatewayId);
  if (sheetsGate !== gatewayId) {
    setSheetsGate(gatewayId);
    setNewAgentVisible(false);
    setEditingBot(null);
    setDetailBot(null);
    setDetailGroup(null);
    setNewGroupVisible(false);
    setLookBot(null);
  }
  const sameGate = opened?.gatewayId === gatewayId;
  const modelRows = useMemo(
    () =>
      scopeModelsToBackend(
        catalogueRows(modelCatalog, undefined, activeGateway?.modelLocks),
        selectedBackendId,
      ),
    [modelCatalog, selectedBackendId, activeGateway?.modelLocks],
  );
  // Where a Bot can live (ADR 0016). Built from the unscoped catalogue: the
  // picker above is narrowed to the selected chat backend, but a new Bot's
  // runtime is its own choice, whatever the thread happens to be on.
  const botRuntimeOptions = useMemo(
    () => botRuntimes(backends, modelCatalog as Record<string, unknown>[]),
    [backends, modelCatalog],
  );

  // D6: export the open Bot's handoff packet. Routines and skills travel only
  // when the screen has read them for this very Bot, so another Bot's never
  // leaks in.
  // Every attempt states its own outcome: the line the last tap left is
  // dropped as this one starts, and a refusal (no sheet, failed write) is
  // recorded under the Export row instead of vanishing with the discarded
  // boolean — the same contract the transcript share keeps.
  const handleExportBot = useCallback(async () => {
    if (!detailBot) return;
    const bot = detailBot;
    const known = handoffExtras?.(bot.id);
    setHandoffShareNotice(undefined);
    const shared = await shareBotHandoff({
      bot: {
        id: bot.id,
        name: bot.displayName,
        description: bot.description ?? undefined,
        soul: soulState.botId === bot.id ? soulState.soul ?? undefined : undefined,
        modelId: bot.model?.default ?? undefined,
      },
      skills: known?.skills ?? [],
      routines: known?.routines ?? [],
    });
    if (shared) return;
    setHandoffShareNotice(shareRefusalCopy());
  }, [detailBot, soulState, handoffExtras]);

  useImperativeHandle(
    ref,
    () => ({
      newBot() {
        setNewAgentError(undefined);
        setEditingBot(null);
        setNewAgentVisible(true);
      },
      edit(bot) {
        setNewAgentError(undefined);
        setEditingBot(bot);
        setNewAgentVisible(true);
      },
      newGroup() {
        setNewGroupError(undefined);
        setNewGroupVisible(true);
      },
      detail(bot) {
        setChoice(null);
        setOpened({ bot, at: Date.now(), gatewayId });
        setDetailBot(bot);
      },
      groupDetail: setDetailGroup,
      look: setLookBot,
    }),
    [gatewayId],
  );

  return (
    <>
      <NewAgentSheet
        key={editingBot ? `edit-${editingBot.id}` : 'create'}
        visible={newAgentVisible}
        busy={newAgentBusy}
        error={newAgentError}
        initial={editingBot ? botToEditInput(editingBot) : undefined}
        // The same normalized catalogue the chat model picker uses. Passing it
        // turns the bot's model pin from a hand-typed `provider/model-id` into a
        // pick, so a typo can no longer pin a model that does not exist.
        models={modelRows}
        runtimes={editingBot ? runtimeForBot(botRuntimeOptions, editingBot) : botRuntimeOptions}
        onClose={() => {
          setNewAgentVisible(false);
          setEditingBot(null);
        }}
        onSubmit={(form) => {
          setNewAgentBusy(true);
          setNewAgentError(undefined);
          const target = editingBot;
          // Edit sends only what the form owns; null explicitly clears a model
          // pin — or a description the Bot already had and the form emptied.
          // `target` is handed over so a blank description field can be told
          // from a Bot that had none to clear.
          const request = target
            ? updateBot({ id: target.id, ...buildBotUpdatePatch(form, target) })
            : createBot({ ...form, modelId: form.modelId ?? undefined, providerId: form.providerId ?? undefined });
          void request
            .then(async (bot) => {
              setNewAgentVisible(false);
              setEditingBot(null);
              // The create/edit landed; the roster re-read that follows is a
              // SECOND read, and it names itself on the roster rather than in
              // the sheet this one just closed. Before, the single `.catch` here
              // covered the whole chain and its only effect was state the closed
              // sheet owns, so a refused `listBots` left the new Agent missing
              // from the roster with nothing on screen saying why (BOT-3).
              if (!(await refresh())) return;
              if (!target && bot.routable) onOpenBot(bot.id);
            })
            .catch((error: unknown) => {
              // Desktop-parity: a refused create or edit speaks verdict +
              // fix, not raw wire text — the new-agent sheet was the last
              // bots-stack surface still rendering the Gate's raw stderr.
              setNewAgentError(describeRoomError(error));
            })
            .finally(() => setNewAgentBusy(false));
        }}
      />

      <CreateGroupSheet
        // Keyed by visibility so every open remounts with clean fields —
        // a half-typed name from a cancelled attempt never leaks back in.
        key={newGroupVisible ? 'new-group-open' : 'new-group-closed'}
        visible={newGroupVisible}
        busy={newGroupBusy}
        error={newGroupError}
        bots={bots}
        inventoryLoaded={inventoryLoaded}
        onClose={() => setNewGroupVisible(false)}
        onCreate={({ name, memberIds }) => {
          setNewGroupBusy(true);
          setNewGroupError(undefined);
          void botGroups
            .create({ name, memberIds })
            .then(async (room) => {
              setNewGroupVisible(false);
              // The Gate's own answer is the fact this navigation rests on: fold
              // the room in before the re-read. The re-list that follows rides
              // the same lossy link the create just did, and `applyGroupRead`
              // keeps the previous list when it fails — so without this fold a
              // room the Gate created a moment ago is missing from a list that
              // claims to be read, and the surface about to open it answers
              // "This room is gone" (GATE-2).
              applyRoom(room);
              await refreshGroups();
              onOpenGroup(room.id);
            })
            .catch((error: unknown) => {
              // Desktop-parity: a refused create speaks verdict + fix, not
              // raw wire text (same rule as every other room surface).
              setNewGroupError(describeRoomError(error));
            })
            .finally(() => setNewGroupBusy(false));
        }}
      />

      <LookStudioSheet botId={lookBot?.id ?? null} name={lookBot?.name} onClose={() => setLookBot(null)} />

      <BotDetailSheet
        bot={detailBot}
        picked={activeGateway?.botModels}
        soul={detailBot && soulState.botId === detailBot.id ? soulState : undefined}
        onClose={() => {
          setDetailBot(null);
          setHandoffShareNotice(undefined);
        }}
        onRetry={handleSoulRetry}
        onMessage={
          described
            ? () => {
                // Same path as tapping the roster row itself; the detail sheet
                // closes first so the chat owns the stage, and an open that
                // lands neither way falls back to the roster exactly like a row
                // tap does.
                const id = described.id;
                setDetailBot(null);
                onOpenBot(id);
              }
            : undefined
        }
        onEdit={
          described && hasBotManagement
            ? () => {
                // Same prefill path as the overflow menu's Edit agent — one form,
                // two doors. The detail sheet closes so the form owns the stage.
                setNewAgentError(undefined);
                setEditingBot(described);
                setNewAgentVisible(true);
                setDetailBot(null);
              }
            : undefined
        }
        onExport={described && handoffShareReady ? handleExportBot : undefined}
        onChangeLook={
          described
            ? () => {
                // The detail sheet closes so the studio owns the stage.
                setLookBot({ id: described.id, name: described.displayName });
                setDetailBot(null);
              }
            : undefined
        }
        isDefault={described?.id === defaultId}
        onMakeDefault={described && gatewayId && sameGate ? () => void makeDefault(described.id) : undefined}
        pinned={described ? home.pins.includes(described.id) : false}
        onTogglePin={described && gatewayId && sameGate ? () => void pinOrUnpin(described.id) : undefined}
        next={next}
        today={today}
        choiceNotice={choice && choice.botId === described?.id ? choice.notice : undefined}
        exportNotice={handoffShareNotice}
        onDismissExportNotice={() => setHandoffShareNotice(undefined)}
      />

      <GroupRoomActionSheet
        room={detailGroup}
        members={bots}
        inventoryLoaded={inventoryLoaded}
        onClose={() => setDetailGroup(null)}
        onOpen={
          detailGroup
            ? () => {
                // Same path as tapping the roster row itself; the sheet
                // closes first so the room owns the stage.
                const id = detailGroup.id;
                onOpenGroup(id);
                setDetailGroup(null);
              }
            : undefined
        }
        onRename={
          detailGroup
            ? (name) =>
                botGroups.rename(detailGroup.id, name).then((room) => {
                  // The Gate's answer is the truth: refresh the roster copy
                  // AND feed the returned room back so the open sheet shows
                  // the new name, not the stale snapshot.
                  setDetailGroup(room);
                  void refreshGroups();
                  return room;
                })
            : undefined
        }
        onDisband={
          detailGroup
            ? () =>
                botGroups.deleteGroup(detailGroup.id).then((result) => {
                  // The room is gone from the Gate; the roster copy is now
                  // authoritative.
                  void refreshGroups();
                  return result;
                })
            : undefined
        }
        onAddMembers={
          detailGroup
            ? (memberIds) =>
                botGroups.addMembers(detailGroup.id, memberIds).then((room) => {
                  // The Gate's answer is the truth: feed the returned room
                  // back so the open sheet shows the joined roster, and
                  // refresh the roster copy behind it.
                  setDetailGroup(room);
                  void refreshGroups();
                  return room;
                })
            : undefined
        }
        onRemoveMember={
          detailGroup
            ? (memberId) =>
                botGroups.leave(detailGroup.id, memberId).then((room) => {
                  // The Gate's answer is the truth: feed the returned room
                  // back so the open sheet shows the shrunken roster, and
                  // refresh the roster copy behind it.
                  setDetailGroup(room);
                  void refreshGroups();
                  return room;
                })
            : undefined
        }
      />
    </>
  );
}
