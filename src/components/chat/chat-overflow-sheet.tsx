import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { VersutusMark } from '@/components/brand/versutus-mark';
import { BotAvatar } from '@/components/chat/bot-avatar';
import { CommandHistorySection } from '@/components/chat/command-history-section';
import { SheetLine } from '@/components/chat/sheet-line';
import { SessionAnalytics } from '@/components/chat/session-analytics';
import { statusColor, statusLabel } from '@/components/connection-badge';
import { BaseSheet, ConfirmSheet, Icon, PressableScale, SheetKey, Text, type IconName } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useBotCrest } from '@/hooks/use-crest-fleet';
import { useTokens } from '@/hooks/use-tokens';
import { formatRelativeTime } from '@/lib/format';
import { BOT_CHAT_TITLE } from '@/lib/gateway/bots';
import type { ConnectionStatus } from '@/lib/gateway/types';
import type { SessionUsageInput } from '@/lib/gateway/session-analytics';
import { haptics } from '@/lib/haptics';

export type ChatSessionStats = {
  title?: string | null;
  messageCount?: number;
  totalTokens?: number;
  costUsd?: number | null;
  lastActive?: number;
};

export type ChatOverflowSheetProps = {
  visible: boolean;
  onClose: () => void;
  /** The Bot this chat is with; it leads the sheet and lends it its colour. */
  bot?: { id: string; name: string };
  /** A chat with no Bot, straight to a backend. */
  directChat?: boolean;
  backendLabel?: string;
  session?: ChatSessionStats | null;
  /** Glance-fold copy. Failed reads only — meters render spendSession. */
  spendCopy?: string;
  /** This thread's sessions.list row. Input and output stay separate. */
  spendSession?: SessionUsageInput | null;
  onReloadHistory: () => void;
  onNewSession: () => void;
  onDisconnect: () => void;
  /**
   * Connection status. The header is one row (back · title · menu), so this
   * sheet is where the status chrome the header dropped lives.
   */
  status?: ConnectionStatus;
  statusDetail?: string;
  pcName?: string;
  /** This chat's name. */
  sessionLabel?: string;
  /** Opens the list of chats. Present on a thread only. */
  onSessionsPress?: () => void;
  /** This chat's read-aloud opt-in, and its toggle. Thread only. */
  speakerOn?: boolean;
  onSpeakerPress?: () => void;
  modelLabel?: string;
  onModelPress?: () => void;
  /** The folder this chat works in. It is fixed once a chat has started. */
  folderName?: string;
  /** Ask, Auto or Planning: what the agent may do without asking here. */
  modeName?: string;
  onModeNamePress?: () => void;
  /** How to carry this chat on at the desk. */
  deskReturn?: React.ReactNode;
  /** Present on a direct chat that has another backend to move to. */
  onRunsOnPress?: () => void;
  /** The context window's fill, only where both numbers are known. */
  memory?: { used: number; limit: number };
  /** Settings entry, so the Chat chrome keeps one without a second header button. */
  onSettingsPress?: () => void;
  /** Prefill composer with /run when the gateway supports agentic runs. */
  onStartRun?: () => void;
  runsSupported?: boolean;
  sessions?: SessionUsageInput[];
  /**
   * Rows the read behind `sessions` held, parsed or not — the count the
   * sparkline's window line is captioned from. Required so no surface can
   * render the caption from the rows that happened to parse.
   */
  rowCount: number;
  /** Present on a Bot's own chat — opens the edit sheet for that Bot. */
  onEditAgent?: () => void;
  /** Opens this chat's file-change review. */
  onChangesPress?: () => void;
};

/** "This chat": who it is with, what can be done with it, and the way out. */
export function ChatOverflowSheet({
  visible,
  onClose,
  bot,
  directChat,
  backendLabel,
  session,
  spendCopy,
  spendSession,
  status,
  statusDetail,
  pcName,
  sessionLabel,
  onSessionsPress,
  speakerOn,
  onSpeakerPress,
  modelLabel,
  onModelPress,
  folderName,
  modeName,
  onModeNamePress,
  deskReturn,
  onRunsOnPress,
  memory,
  onSettingsPress,
  onReloadHistory,
  onNewSession,
  onDisconnect,
  onStartRun,
  runsSupported = false,
  sessions = [],
  rowCount,
  onEditAgent,
  onChangesPress,
}: ChatOverflowSheetProps) {
  const tokens = useTokens();
  const crest = useBotCrest(bot?.id ?? '', bot?.name);
  const tone = bot ? crest.tone : undefined;
  // Disconnect arms a danger confirmation first — same pattern as chat delete
  // and group disband — so the tap cannot drop the connection alone.
  const [disconnectArmed, setDisconnectArmed] = useState(false);
  const [more, setMore] = useState(false);
  if (!visible && disconnectArmed) setDisconnectArmed(false);
  if (!visible && more) setMore(false);

  const lastActive = session?.lastActive ?? spendSession?.last_active;
  const count = session?.messageCount;
  const withName = bot?.name ?? backendLabel;
  // A Bot's own chat is stored under a fixed title; say whose it is instead.
  const defaultNamed = !!bot && sessionLabel === BOT_CHAT_TITLE;
  const title = defaultNamed ? `Chat with ${bot.name}` : (sessionLabel ?? 'This chat');
  const note = [
    withName && !defaultNamed ? `With ${withName}` : undefined,
    count ? `${count} ${count === 1 ? 'message' : 'messages'}` : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
  const linkState = status
    ? [statusLabel(status), statusDetail && status !== 'pairing' ? statusDetail : undefined]
        .filter(Boolean)
        .join(' · ')
    : undefined;
  const pcValue = [pcName, status ? statusLabel(status) : undefined].filter(Boolean).join(' · ');
  const used = memory && memory.limit > 0 ? Math.min(1, Math.max(0, memory.used / memory.limit)) : undefined;

  /** Every row and key but the switch leaves the sheet behind what it opens. */
  const leave = (run: () => void) => () => {
    run();
    onClose();
  };

  return (
    <>
      <BaseSheet
        visible={visible}
        title={title}
        note={note || undefined}
        tone={tone}
        hero={
          bot ? (
            <BotAvatar botId={bot.id} name={bot.name} size={96} wake />
          ) : directChat ? (
            <VersutusMark size={96} />
          ) : undefined
        }
        onClose={onClose}
        closeLabel="Close"
        footer={
          <View style={styles.foot}>
            <FootButton
              label="Reload"
              icon={{ ios: 'arrow.clockwise', android: 'refresh', web: 'refresh' }}
              color={tokens.textSecondary}
              onPress={leave(onReloadHistory)}
            />
            <FootButton
              label="Disconnect"
              icon={{ ios: 'power', android: 'power_settings_new', web: 'power_settings_new' }}
              color={tokens.statusDisconnected}
              onPress={() => setDisconnectArmed(true)}
            />
          </View>
        }>
        <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
          {status && status !== 'connected' ? (
            <View testID="chat-link-state" style={styles.linkState}>
              <View style={[styles.dot, { backgroundColor: statusColor(tokens, status) }]} />
              <Text variant="caption" color="secondary" style={styles.linkWords}>
                {linkState}
              </Text>
            </View>
          ) : null}

          <View style={styles.keys}>
            <SheetKey
              label="New chat"
              icon={{ ios: 'square.and.pencil', android: 'edit_square', web: 'edit_square' }}
              onPress={leave(onNewSession)}
            />
            {onSessionsPress ? (
              <SheetKey
                label="Chats"
                icon={{ ios: 'bubble.left.and.bubble.right', android: 'forum', web: 'forum' }}
                onPress={leave(onSessionsPress)}
              />
            ) : null}
            {onChangesPress ? (
              <SheetKey
                label="Changes"
                icon={{ ios: 'doc.text.magnifyingglass', android: 'difference', web: 'difference' }}
                onPress={leave(onChangesPress)}
              />
            ) : null}
            {onSpeakerPress ? (
              // A setting: flipping it leaves the sheet open.
              <SheetKey
                label="Read aloud"
                icon={{
                  ios: speakerOn ? 'speaker.wave.2.fill' : 'speaker.slash.fill',
                  android: speakerOn ? 'volume_up' : 'volume_off',
                  web: speakerOn ? 'volume_up' : 'volume_off',
                }}
                lit={speakerOn === true}
                tone={tone?.from}
                onPress={onSpeakerPress}
              />
            ) : null}
          </View>

          {onModelPress ? (
            <SheetLine
              first
              label="Model"
              value={modelLabel}
              icon={{ ios: 'cube', android: 'deployed_code', web: 'deployed_code' }}
              onPress={leave(onModelPress)}
            />
          ) : null}
          {modeName && onModeNamePress ? (
            <SheetLine
              label="Mode"
              value={modeName}
              icon={{ ios: 'checkmark.shield', android: 'verified_user', web: 'verified_user' }}
              accessibilityHint="Choose what the agent may do without asking"
              onPress={leave(onModeNamePress)}
            />
          ) : null}
          {folderName ? (
            <SheetLine
              label="Folder"
              value={folderName}
              icon={{ ios: 'folder', android: 'folder', web: 'folder' }}
            />
          ) : null}
          {onRunsOnPress ? (
            <SheetLine
              label="Runs on"
              value={backendLabel}
              icon={{ ios: 'terminal', android: 'terminal', web: 'terminal' }}
              onPress={leave(onRunsOnPress)}
            />
          ) : null}
          {used !== undefined ? (
            <SheetLine
              label="Memory used"
              value={`${Math.round(used * 100)}%`}
              icon={{ ios: 'clock', android: 'schedule', web: 'schedule' }}>
              <View style={[styles.bar, { backgroundColor: tokens.backgroundRaised }]}>
                <View style={[styles.barFill, { width: `${Math.round(used * 100)}%`, backgroundColor: tone?.from ?? tokens.accent }]} />
              </View>
            </SheetLine>
          ) : null}
          {onEditAgent ? (
            <SheetLine
              label={`Edit ${bot?.name ?? 'Bot'}`}
              icon={{ ios: 'pencil', android: 'edit', web: 'edit' }}
              onPress={leave(onEditAgent)}
            />
          ) : null}
          {pcName ? (
            <SheetLine
              label="PC"
              value={pcValue}
              icon={{ ios: 'desktopcomputer', android: 'monitor', web: 'monitor' }}
              onPress={onSettingsPress ? leave(onSettingsPress) : undefined}
            />
          ) : null}
          {deskReturn}
          <SheetLine
            label="More"
            icon={{ ios: 'ellipsis', android: 'more_horiz', web: 'more_horiz' }}
            expanded={more}
            onPress={() => setMore(!more)}
          />

          {more ? (
            <View>
              {spendSession ? (
                <SessionAnalytics
                  session={spendSession}
                  sessions={sessions}
                  rowCount={rowCount}
                  messageCount={session?.messageCount}
                  lastActive={lastActive}
                />
              ) : spendCopy ? (
                <Text variant="caption" color="tertiary" style={styles.aside}>
                  {spendCopy}
                </Text>
              ) : null}
              {!spendSession && lastActive ? (
                <Text variant="caption" color="tertiary" style={styles.aside}>
                  Last active {formatRelativeTime(lastActive)}
                </Text>
              ) : null}
              {runsSupported && onStartRun ? (
                <SheetLine
                  label="Run a task"
                  icon={{ ios: 'bolt.fill', android: 'bolt', web: 'bolt' }}
                  onPress={leave(onStartRun)}
                />
              ) : null}
              <CommandHistorySection />
              {onSettingsPress ? (
                <SheetLine
                  label="Settings"
                  icon={{ ios: 'gearshape', android: 'settings', web: 'settings' }}
                  onPress={leave(onSettingsPress)}
                />
              ) : null}
            </View>
          ) : null}
        </ScrollView>
      </BaseSheet>
      <ConfirmSheet
        visible={visible && disconnectArmed}
        title="Disconnect gateway?"
        message="The gateway connection drops and this Chat clears its messages until you connect again."
        confirmLabel="Disconnect gateway"
        danger
        onCancel={() => setDisconnectArmed(false)}
        onConfirm={() => {
          setDisconnectArmed(false);
          onDisconnect();
          onClose();
        }}
      />
    </>
  );
}

function FootButton({
  label,
  icon,
  color,
  onPress,
}: {
  label: string;
  icon: IconName;
  color: string;
  onPress: () => void;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={async () => {
        await haptics.selection();
        onPress();
      }}
      style={styles.footButton}>
      <Icon name={icon} size={18} color={color} />
      <Text variant="callout" style={{ color }}>
        {label}
      </Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // The list gives way to the foot when the sheet meets its ceiling.
  scroll: { flexGrow: 0, flexShrink: 1 },
  linkState: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  linkWords: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  keys: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'flex-start',
    paddingTop: 10,
    paddingBottom: 14,
  },
  bar: { width: 92, height: 5, borderRadius: 3, overflow: 'hidden' },
  barFill: { height: 5 },
  aside: { paddingBottom: Spacing.two },
  foot: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  footButton: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, minWidth: 44 },
});
