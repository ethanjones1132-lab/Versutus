// ─── Settings → Notifications (Solution A5/A6) ─────────────────────────────
// This device's relay preferences live on the Gate (`notifications.*`), keyed
// by the paired-device grant: the enable toggle, rich bodies, quiet hours, a
// per-Bot allowlist, widget updates, and the Gate's own test round trip.

import { useEffect, useState } from 'react';
import { useIsFocused, useRouter } from 'expo-router';
import { StyleSheet, Switch, View } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { BaseSheet, Button, ErrorCard, GlassSurface, Icon, RowGroup, RowGroupRow, Skeleton, Text, TextField } from '@/components/ui';
import { useTokens } from '@/hooks/use-tokens';
import { useNotificationPreferences } from '@/hooks/use-notification-preferences';
import { useGateway } from '@/context/gateway-provider';
import { usePcHealth } from '@/context/pc-health-provider';
import { glow } from '@/lib/motion/glow';
import { gatewayName } from '@/lib/gateway/gateway-name';
import { pairedDevicesReadFromUnknown } from '@/lib/gateway/paired-devices';
import { TellMeWhen } from './tell-me-when';
import {
  botFilterRows,
  formatMinutes,
  parseQuietHoursInput,
  toggleBotFilter,
} from '@/lib/notifications/preference-forms';
import { Spacing } from '@/constants/tokens';

/** What the filter rows need of a Bot; the rest of the roster DTO is not drawn. */
type RosterBot = { id: string; displayName: string };

/**
 * How long a roster this device has already read stands as the answer. A connect
 * inside this window is the same Gate coming back — a blip, a resume, a screen
 * that remounted — and re-reading it spends a `/v1/bots` on an inventory nothing
 * has had the chance to change. Past it the list is revalidated, and only then.
 */
const ROSTER_REVALIDATE_MS = 30_000;

/**
 * The last good roster per gateway, and the reads still in the air.
 *
 * FALLBACK, and it is a real limitation: the app's shared roster cache is Chat's
 * (`readCached('roster', …)` in `@/lib/cache/swr-store`), and it is not reachable
 * from this card — the provider hands out an uncached `listBots` and no roster
 * field, so there is nothing to borrow. Until the provider can serve that read,
 * the minimum is kept here: module-level so two mounted copies of this card, and
 * a re-render that re-runs the effect, spend ONE read between them.
 */
const rosterCache = new Map<string, { bots: RosterBot[]; readAt: number }>();
const rosterReads = new Map<string, Promise<RosterBot[]>>();
/** The filter before anything has been read: no roster, only the stored ids. */
const NO_BOTS: RosterBot[] = [];

/** One `/v1/bots` per gateway, shared by everything waiting on it. */
function readRoster(gatewayId: string, listBots: () => Promise<{ id: string; displayName: string }[]>): Promise<RosterBot[]> {
  const inFlight = rosterReads.get(gatewayId);
  if (inFlight) return inFlight;
  const read: Promise<RosterBot[]> = listBots()
    .then((bots) => {
      const named = bots.map(({ id, displayName }) => ({ id, displayName }));
      rosterCache.set(gatewayId, { bots: named, readAt: Date.now() });
      return named;
    })
    .finally(() => {
      if (rosterReads.get(gatewayId) === read) rosterReads.delete(gatewayId);
    });
  rosterReads.set(gatewayId, read);
  return read;
}

export function NotificationsSection() {
  const { activeGateway } = useGateway();
  return <NotificationSettings key={activeGateway?.id ?? ''} />;
}

function AlertChoices({ enabled }: { enabled: boolean }) {
  const pc = usePcHealth(false);
  const { activeGateway, deviceId, gatewayRequest } = useGateway();
  const router = useRouter();
  const [grant, setGrant] = useState<{ id: string; allowed: boolean }>();
  const id = activeGateway?.id;
  const supported = Boolean(pc.settings);
  useEffect(() => {
    if (!supported || !id || !deviceId) return;
    let live = true;
    void gatewayRequest('device.list').then(payload => {
      if (!live) return;
      const read = pairedDevicesReadFromUnknown(payload);
      const device = read.ok ? read.devices.find(row => row.deviceId === deviceId) : undefined;
      const allowed = read.ok && (device ? !device.revoked && device.scopes.includes('routines:manage') : true);
      setGrant({ id, allowed });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [supported, id, deviceId, gatewayRequest]);
  if (!pc.settings) return null;
  const canManage = grant?.id === id && grant?.allowed === true;
  return <TellMeWhen settings={pc.settings} enabled={enabled} canManage={canManage}
    pcName={gatewayName(activeGateway)} saving={pc.saving} error={pc.error}
    save={next => void pc.save(next)} openRoutines={() => router.push('/routines')} />;
}

function clockWords(minutes: number) {
  const hour = Math.floor(minutes / 60);
  const min = minutes % 60;
  return `${hour % 12 || 12}${min ? ':' + String(min).padStart(2, '0') : ''} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function NotificationSettings() {
  const tokens = useTokens();
  const {
    prefs,
    loading,
    saving,
    sendingTest,
    permission,
    error,
    testResult,
    connected,
    synced,
    setPatch,
    setEnabled,
    sendTest,
    reload,
  } = useNotificationPreferences();

  const focused = useIsFocused();
  const pc = usePcHealth(focused);
  const [quietOpen, setQuietOpen] = useState(false);
  const [quietStart, setQuietStart] = useState('');
  const [quietEnd, setQuietEnd] = useState('');
  const [quietError, setQuietError] = useState<string | null>(null);
  // Whether the fields hold an edit the Gate has not taken. While it does, they
  // are the operator's: a stored window arriving from anywhere — another switch
  // on this card, another device, the Gate's own default — must not land on top
  // of what is being typed.
  const [quietDirty, setQuietDirty] = useState(false);

  // The roster feeds the switch rows. It is the last known good one: the card
  // paints it before the network is asked, a connect inside the freshness window
  // asks nothing, and a refused read keeps what the operator was looking at —
  // a failed read used to clear the filter to `[]`, which reads as "no Bots"
  // about a Gate that had one a moment ago.
  const { listBots, activeGateway } = useGateway();
  // The cache is keyed by gateway, and so is the answer a live read produced: a
  // switch is a different inventory, and one Gate's Bots must never be named for
  // another's. No id means no second Gate to confuse it with.
  const gatewayId = activeGateway?.id ?? '';
  // Two lists, in order of authority: what a read really answered for THIS
  // gateway, and what this device already had. The remembered one is what paints
  // before the network is asked — deriving it here is the paint, with no effect
  // and no extra render in between.
  const remembered = rosterCache.get(gatewayId);
  const [answered, setAnswered] = useState<{ gatewayId: string; bots: RosterBot[] } | null>(null);
  const rosterBots = answered?.gatewayId === gatewayId ? answered.bots : remembered?.bots ?? NO_BOTS;
  useEffect(() => {
    if (!connected) return undefined;
    let live = true;
    const held = rosterCache.get(gatewayId);
    // Fresh enough is already the answer: this connect reads nothing.
    if (held && Date.now() - held.readAt < ROSTER_REVALIDATE_MS) return undefined;
    void readRoster(gatewayId, listBots)
      .then((bots) => {
        if (live) setAnswered({ gatewayId, bots });
      })
      .catch(() => {
        // Only a landed read may replace the list. A refusal keeps what is on
        // screen, and an empty-but-ok answer is the Gate telling the truth.
      });
    return () => {
      live = false;
    };
  }, [connected, gatewayId, listBots]);

  const filterRows = botFilterRows(rosterBots, prefs.botIds);

  // What the Gate has stored, as text. The hook answers every read and every
  // write with a FRESH row, so these are the window's VALUES and not the row's
  // identity: an identity dependency re-seeded the fields from any other switch
  // on this card and threw away what the operator was typing.
  const storedStart = prefs.quietHours ? formatMinutes(prefs.quietHours.startMinutes) : '';
  const storedEnd = prefs.quietHours ? formatMinutes(prefs.quietHours.endMinutes) : '';

  // The Gate is the authority for the window it HOLDS; the fields are the
  // operator's until a save takes it. So a stored change re-seeds only while
  // there is no unsaved edit — after a save, and after a change made elsewhere
  // while the draft is clean.
  useEffect(() => {
    if (quietDirty) return;
    const timer = setTimeout(() => {
      setQuietStart(storedStart);
      setQuietEnd(storedEnd);
    }, 0);
    return () => clearTimeout(timer);
  }, [quietDirty, storedStart, storedEnd]);

  if (!connected) {
    return (
      // Nothing to set here yet: one quiet line, not a box holding a paragraph.
      <View style={styles.quiet}>
        <Icon name={{ ios: 'bell.slash', android: 'notifications_off', web: 'notifications_off' }} size={15} color="textTertiary" />
        <Text variant="caption" color="secondary" style={styles.quietText}>
          Connect to a Versutus Gate to manage push notifications. Hermes and OpenClaw gateways do not relay them.
        </Text>
      </View>
    );
  }

  const saveQuietHours = () => {
    const parsed = parseQuietHoursInput(quietStart, quietEnd);
    if ('error' in parsed) {
      setQuietError(parsed.error);
      return;
    }
    setQuietError(null);
    // The typed window is the operator's until the Gate takes it: a refusal
    // leaves it on screen to try again, and a taken save hands the fields back.
    void setPatch({ quietHours: parsed.quietHours }).then((saved) => {
      if (!saved) return;
      setQuietDirty(false);
      setQuietOpen(false);
    });
  };

  const saveBotFilter = (rows: Parameters<typeof toggleBotFilter>[0]) => {
    // Row removals save immediately; there is no separate save button to lose
    // a switch toggle behind.
    return (botId: string, value: boolean) => {
      const patch = toggleBotFilter(rows, botId, value);
      void setPatch({ botIds: patch.botIds });
    };
  };

  const window = prefs.quietHours;
  const quietTitle = window ? `${clockWords(window.startMinutes)} to ${clockWords(window.endMinutes)}` : 'Off';
  const quietLine = window ? `What’s still wrong at ${clockWords(window.endMinutes).replace(/ (AM|PM)$/, '')} comes as one notice` : 'Choose when notices wait';

  return (
    <View style={styles.container}>
      {error ? (
        <ErrorCard
          cause={error}
          affected="Push notification preferences on this device"
          next="Retry — the switches below stay locked until the Gate's own settings are read."
          onRetry={() => void reload()}
        />
      ) : null}

      {pc.now?.unreadable ? (
        <ErrorCard
          title="Alerts have stopped"
          cause="The PC can’t read its saved alert file."
          affected="Hermes and routine notices, and the morning brief."
          next="On the PC, move alerts/state.json out of the Gate’s folder, then choose your alerts again."
        />
      ) : null}

      {!pc.settings ? master() : null}

      {loading ? (
        <>
          <Skeleton width="90%" height={44} />
          <Skeleton width="76%" height={44} />
          <Skeleton width="90%" height={44} />
        </>
      ) : (
        <>
          {pc.settings ? (
            <>
              <AlertChoices enabled={synced && prefs.enabled && permission !== 'denied'} />
              <SectionHead title="Quiet hours" />
              <GlassSurface radius={26} style={styles.alertGroup}>
                <RowGroupRow title={quietTitle} subtitle={quietLine} subtitleLines={2} onPress={() => setQuietOpen(true)} style={styles.alertRow} />
              </GlassSurface>
              <Text color="secondary" style={styles.pcNote}>These come from your PC. If it is off, asleep or offline, nothing can reach you.</Text>
              <BaseSheet visible={quietOpen} title="Quiet hours" onClose={() => setQuietOpen(false)}>
                {quietEditor()}
              </BaseSheet>
              {master()}
            </>
          ) : null}
          <SectionHead title="What arrives" />
          <RowGroup>
            <View style={styles.block}>
              <View style={styles.row}>
                <Text variant="body">Rich message text</Text>
                <Switch
                  value={prefs.richBody}
                  onValueChange={(value) => void setPatch({ richBody: value })}
                  trackColor={{ true: tokens.accent, false: tokens.controlTrackOff }}
                  thumbColor={tokens.textPrimary}
                  disabled={saving || !synced}
                  accessibilityLabel="Include message text in notifications"
                  accessibilityState={{ checked: prefs.richBody }}
                />
              </View>
              <Text variant="caption" color="secondary">
                Off shows titles only. To hide results on the widget, use Privacy in Settings.
              </Text>
              <View style={styles.row}>
                <Text variant="body">Home-screen widget updates</Text>
                <Switch
                  value={prefs.widgetUpdates}
                  onValueChange={(value) => void setPatch({ widgetUpdates: value })}
                  trackColor={{ true: tokens.accent, false: tokens.controlTrackOff }}
                  thumbColor={tokens.textPrimary}
                  disabled={saving || !synced}
                  accessibilityLabel="Send data-only widget updates"
                  accessibilityState={{ checked: prefs.widgetUpdates }}
                />
              </View>
            </View>
          </RowGroup>

          {!pc.settings ? <><SectionHead title="Quiet hours" />{quietEditor()}</> : null}

          <SectionHead title="Bot filter" />
          <RowGroup>
            <View style={styles.block}>
              <Text variant="caption" color="secondary">
                Switch a Bot on to let its replies and routines reach this device. With every switch off, every Bot may
                notify. Approvals and run results always come through.
              </Text>
              {filterRows.map((row) => (
                <View key={row.botId} style={styles.row}>
                  <Text variant="body" style={styles.filterName} numberOfLines={1}>
                    {row.kind === 'bot' ? row.displayName : row.botId}
                    {row.kind === 'unknown' ? (
                      <Text variant="caption" color="secondary">
                        {' '}
                        (unknown id)
                      </Text>
                    ) : null}
                  </Text>
                  <Switch
                    value={row.enabled}
                    onValueChange={(value) => saveBotFilter(filterRows)(row.botId, value)}
                    trackColor={{ true: tokens.accent, false: tokens.controlTrackOff }}
                    thumbColor={tokens.textPrimary}
                    disabled={saving || !synced}
                    accessibilityLabel={`Allow ${row.kind === 'bot' ? row.displayName : row.botId} notifications`}
                    accessibilityState={{ checked: row.enabled }}
                  />
                </View>
              ))}
            </View>
          </RowGroup>
        </>
      )}

      <SectionHead title="Test" />
      <RowGroup>
        <View style={styles.block}>
          <Text variant="caption" color="secondary">
            The Gate sends one notice to this device. Background or kill the app first — a notice arriving
            while the app is open is deliberately not shown.
          </Text>
          <Button
            label={sendingTest ? 'Sending…' : 'Send test notification'}
            onPress={() => void sendTest()}
            disabled={sendingTest || saving}
            busy={sendingTest}
          />
          {testResult ? <Text color="secondary">{testResult}</Text> : null}
        </View>
      </RowGroup>
    </View>
  );
  function master() {
    return (
      <RowGroup>
        <View style={styles.block}>
          <View style={styles.row}>
            <Text variant="body" style={styles.title}>Push notifications</Text>
            {loading ? (
              <Skeleton width={51} height={31} radius={16} />
            ) : (
              <Switch
                value={prefs.enabled}
                onValueChange={(value) => void setEnabled(value)}
                trackColor={{ true: tokens.accent, false: tokens.controlTrackOff }}
                thumbColor={tokens.textPrimary}
                disabled={saving || !synced}
                accessibilityLabel="Push notifications from this Gate"
                accessibilityState={{ checked: prefs.enabled }}
              />
            )}
          </View>
          <Text variant="caption" color="secondary">
            Your phone asks for permission when you turn this on.
            {permission === 'denied' ? ' The OS currently reports notifications as denied.' : ''}
          </Text>
        </View>
      </RowGroup>
    );
  }

  function quietEditor() {
    return (
      <RowGroup>
        <View style={styles.block}>
          <Text variant="caption" color="secondary">
            The Gate sends no notices between these times, in this phone’s time zone. Leave both empty for none.
          </Text>
          <View style={styles.timeRow}>
            <View style={styles.timeField}>
              <Text variant="caption" color="secondary">
                From
              </Text>
              <TextField
                value={quietStart}
                onChangeText={(text) => {
                  setQuietStart(text);
                  setQuietDirty(true);
                }}
                placeholder="22:00"
                accessibilityLabel="Quiet hours start, HH:MM"
              />
            </View>
            <View style={styles.timeField}>
              <Text variant="caption" color="secondary">
                To
              </Text>
              <TextField
                value={quietEnd}
                onChangeText={(text) => {
                  setQuietEnd(text);
                  setQuietDirty(true);
                }}
                placeholder="07:00"
                accessibilityLabel="Quiet hours end, HH:MM"
              />
            </View>
          </View>
          {quietError ? <Text color="secondary">{quietError}</Text> : null}
          <Button label={saving ? 'Saving…' : 'Save quiet hours'} onPress={saveQuietHours} disabled={saving || !synced} />
          <View style={styles.row}>
            <Text variant="body" style={styles.title}>Let approvals through</Text>
            <Switch
              value={prefs.quietHoursAllowApprovals}
              onValueChange={(value) => void setPatch({ quietHoursAllowApprovals: value })}
              trackColor={{ true: tokens.accent, false: tokens.controlTrackOff }}
              thumbColor={tokens.textPrimary}
              disabled={saving || !synced}
              accessibilityLabel="Let approval notices through during quiet hours"
              accessibilityState={{ checked: prefs.quietHoursAllowApprovals }}
            />
          </View>
          <Text variant="caption" color="secondary">
            An approval holds up a run until you answer, so it can still ring in quiet hours.
          </Text>
        </View>
      </RowGroup>
    );
  }

}

const styles = StyleSheet.create({
  container: { gap: Spacing.two },
  alertGroup: { backgroundColor: '#0E0E14', ...glow('linear-gradient(160deg, rgba(139,124,255,0.17), rgba(139,124,255,0.05) 60%)'), borderTopWidth: 1, borderTopColor: '#534D79', paddingHorizontal: 18, paddingVertical: 5 },
  alertRow: { paddingHorizontal: 0, minHeight: 62 },
  pcNote: { fontSize: 14, lineHeight: 20, paddingHorizontal: 6, marginVertical: 10 },
  quiet: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.two, paddingHorizontal: Spacing.two },
  quietText: { flex: 1 },
  block: { gap: Spacing.two, paddingHorizontal: 14, paddingVertical: Spacing.two },
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Spacing.two },
  title: { flex: 1 },
  timeRow: { flexDirection: 'row', gap: Spacing.two },
  timeField: { flex: 1, gap: 4 },
  filterName: { flex: 1 },
});
