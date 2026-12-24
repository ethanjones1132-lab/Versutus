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
import { pushDeviceParams } from '@/lib/notifications/push-registration';

type Read = 'models' | 'agents' | 'notifications' | 'phones';
type Lines = Partial<Record<Read, string>>;

const READ_AGAIN_MS = 60_000;
/** What was last read of each PC, so coming back shows it and asks no sooner than a minute. */
const held = new Map<string, { lines: Lines; readAt: number }>();

export function resetOnThisPcForTests() {
  held.clear();
}

function useLines(ready: boolean): Lines {
  const { activeGateway, gatewayRequest, gatewayFetch, deviceId } = useGateway();
  const focused = useIsFocused();
  const id = activeGateway?.id;
  /** The PC the reads would reach right now. */
  const reaching = useRef<string | undefined>(undefined);
  const [shown, setShown] = useState<{ id: string; lines: Lines }>();

  useEffect(() => {
    reaching.current = ready ? id : undefined;
  }, [ready, id]);

  useEffect(() => {
    if (!focused || !ready || !id) return;
    const entry = held.get(id) ?? { lines: {}, readAt: -READ_AGAIN_MS };
    if (Date.now() - entry.readAt < READ_AGAIN_MS) return;
    entry.readAt = Date.now();
    held.set(id, entry);
    const reads: [Read, () => Promise<string | undefined>][] = [
      ['models', async () => modelsLine(await createProviderClient(gatewayRequest).list())],
      ['agents', async () => agentsLine(await createEnvironmentClient(gatewayRequest, gatewayFetch).list())],
      [
        'notifications',
        async () =>
          notificationsLine(await gatewayRequest('notifications.preferences.get', await pushDeviceParams())),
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
      for (const [key, read] of reads) {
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
  }, [focused, ready, id, gatewayRequest, gatewayFetch, deviceId]);

  if (!id) return {};
  return shown?.id === id ? shown.lines : (held.get(id)?.lines ?? {});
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
  gate,
}: {
  name: string;
  /** Connected to a Gate, so its lines can be read. */
  ready: boolean;
  /** The PC is not answering. */
  broken: boolean;
  /** False for a server that is not a Gate: only its checks are worth opening. */
  gate: boolean;
}) {
  const router = useRouter();
  const lines = useLines(ready && gate);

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
                subtitle={broken ? 'Shown when it is back' : line}
                subtitleLines={2}
                icon={ICONS[key]}
                // Only a PC that is not answering closes them: a short drop
                // and reconnect changes nothing here.
                muted={broken}
                onPress={broken ? undefined : () => router.push(`/gateway/setup?section=${key}`)}
              />
            </View>
          );
        })}
      </RowGroup>
    </View>
  );
}
