/**
 * What is on the chosen PC: a row for each, with one true line under it. A line
 * is empty until it has been read, and keeps the last one when a re-read fails.
 */
import { useIsFocused, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { RowGroup, RowGroupRow, type IconName } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { createEnvironmentClient } from '@/lib/gateway/environment-client';
import {
  agentsLine,
  modelsLine,
  notificationsLine,
  phonesLine,
  SECTION_TITLES,
  type Section,
} from '@/lib/gateway/on-this-pc';
import { pairedDevicesReadFromUnknown } from '@/lib/gateway/paired-devices';
import { createProviderClient } from '@/lib/gateway/provider-client';
import { notificationsBlocked, pushDeviceParams } from '@/lib/notifications/push-registration';

type Read = 'models' | 'agents' | 'notifications' | 'phones';
type Lines = Partial<Record<Read, string>>;

const READ_AGAIN_MS = 60_000;
/**
 * What was last read of each PC, so coming back shows it and asks no sooner
 * than a minute. A row that was opened is read again sooner.
 */
const held = new Map<string, { lines: Lines; readAt: number; opened: Set<string> }>();

export function resetOnThisPcForTests() {
  held.clear();
}

function useLines(ready: boolean, pulls: number): { lines: Lines; markOpened: (key: string) => void } {
  const { activeGateway, gatewayRequest, gatewayFetch, deviceId } = useGateway();
  const focused = useIsFocused();
  const id = activeGateway?.id;
  /** The PC the reads would reach right now. */
  const reaching = useRef<string | undefined>(undefined);
  const [shown, setShown] = useState<{ id: string; lines: Lines }>();

  useEffect(() => {
    reaching.current = ready ? id : undefined;
  }, [ready, id]);

  // A pull reads every line again, whatever its age.
  const pulled = useRef(pulls);
  useEffect(() => {
    if (pulled.current === pulls) return;
    pulled.current = pulls;
    const entry = id ? held.get(id) : undefined;
    if (entry) entry.readAt = -READ_AGAIN_MS;
  }, [pulls, id]);

  useEffect(() => {
    if (!focused || !ready || !id) return;
    const entry = held.get(id) ?? { lines: {}, readAt: -READ_AGAIN_MS, opened: new Set<string>() };
    const all = Date.now() - entry.readAt >= READ_AGAIN_MS;
    if (!all && !entry.opened.size) return;
    const opened = new Set(entry.opened);
    entry.opened.clear();
    if (all) entry.readAt = Date.now();
    held.set(id, entry);
    const reads: [Read, () => Promise<string | undefined>][] = [
      ['models', async () => modelsLine(await createProviderClient(gatewayRequest).list())],
      ['agents', async () => agentsLine(await createEnvironmentClient(gatewayRequest, gatewayFetch).list())],
      [
        'notifications',
        async () =>
          // What the phone blocks, no setting on the PC can turn on.
          (await notificationsBlocked())
            ? 'Blocked in this phone’s settings'
            : notificationsLine(await gatewayRequest('notifications.preferences.get', await pushDeviceParams())),
      ],
      [
        'phones',
        async () => {
          if (!deviceId) return undefined;
          const read = pairedDevicesReadFromUnknown(await gatewayRequest('device.list'));
          return read.ok ? phonesLine(read.devices, deviceId) : undefined;
        },
      ],
    ];
    void (async () => {
      // One after another: this host serves one request at a time.
      for (const [key, read] of reads.filter(([name]) => all || opened.has(name))) {
        let line: string | undefined;
        if (reaching.current === id) line = await read().catch(() => undefined);
        // An answer that came after the PC changed belongs to nobody.
        if (reaching.current !== id) {
          entry.readAt = -READ_AGAIN_MS;
          return;
        }
        if (!line) continue;
        entry.lines = { ...entry.lines, [key]: line };
        setShown({ id, lines: entry.lines });
      }
    })();
  }, [focused, ready, id, gatewayRequest, gatewayFetch, deviceId, pulls]);

  const markOpened = (key: string) => {
    if (id) held.get(id)?.opened.add(key);
  };
  if (!id) return { lines: {}, markOpened };
  return { lines: shown?.id === id ? shown.lines : (held.get(id)?.lines ?? {}), markOpened };
}

type RowKey = Exclude<Section, 'add'>;

const ICONS: Record<RowKey, IconName> = {
  models: { ios: 'cube', android: 'deployed_code', web: 'deployed_code' },
  agents: { ios: 'terminal', android: 'terminal', web: 'terminal' },
  notifications: { ios: 'bell', android: 'notifications', web: 'notifications' },
  phones: { ios: 'iphone', android: 'smartphone', web: 'smartphone' },
  checks: { ios: 'waveform.path.ecg', android: 'monitor_heart', web: 'monitor_heart' },
};

const ALL: RowKey[] = ['models', 'agents', 'notifications', 'phones', 'checks'];
const CHECKS_LINE = 'Health, versions, what this Gate can do';

export function OnThisPc({
  name,
  ready,
  broken,
  idle = false,
  gate,
  pulls = 0,
}: {
  name: string;
  /** Connected to a Gate, so its lines can be read. */
  ready: boolean;
  /** The PC is not answering. */
  broken: boolean;
  /** Nothing has been tried yet. */
  idle?: boolean;
  /** False for a server that is not a Gate: only its checks are worth opening. */
  gate: boolean;
  /** Counts pulls to refresh. */
  pulls?: number;
}) {
  const router = useRouter();
  const { lines, markOpened } = useLines(ready && gate, pulls);
  const closed = broken || idle;
  const waiting = broken ? 'Shown when it is back' : 'Shown when you connect';

  return (
    <View testID="on-this-pc">
      {gate ? <SectionHead title={`On ${name}`} /> : null}
      <RowGroup>
        {(gate ? ALL : (['checks'] as RowKey[])).map((key) => {
          const line = key === 'checks' ? CHECKS_LINE : lines[key];
          return (
            <View key={key} testID={`on-this-pc-${key}`}>
              <RowGroupRow
                title={SECTION_TITLES[key]}
                subtitle={closed ? waiting : line}
                subtitleLines={2}
                icon={ICONS[key]}
                // Only a PC that is not answering, or not yet tried, closes them:
                // a short drop and reconnect changes nothing here.
                muted={closed}
                onPress={
                  closed
                    ? undefined
                    : () => {
                        markOpened(key);
                        router.push(`/gateway/setup?section=${key}`);
                      }
                }
              />
            </View>
          );
        })}
      </RowGroup>
    </View>
  );
}
