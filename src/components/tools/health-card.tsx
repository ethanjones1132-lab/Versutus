import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { useTools } from '@/context/tools-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { useTokens } from '@/hooks/use-tokens';
import { memoryLine, type PcHealth, sizeOf } from '@/lib/tools/health';
import { SectionHead } from './section-head';

const EVERY_MS = 5_000;

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** How busy the PC is. A Gate that cannot say has no section. */
export function HealthCard({ active }: { active: boolean }) {
  const scope = useTools().scope;
  const supported = !!useGateway().activeManifest?.endpoints?.systemHealth;
  const [kept, keep] = useState<{ scope?: string; reading?: PcHealth; got?: number; error?: string }>({});
  const tools = useTools();
  const foreground = useAppForeground();
  const { gatewayFetch } = useGateway();
  const watching = supported && active && foreground && tools.connected;

  useEffect(() => {
    if (!watching) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const response = await gatewayFetch('/v1/system/health');
        const body = await response.json();
        if (!response.ok) throw new Error(body?.error?.message ?? 'Couldn’t read this PC.');
        // Timed by the phone: the two clocks need not agree.
        if (live) keep({ scope, reading: body as PcHealth, got: Date.now() });
      } catch (error) {
        if (live) keep((last) => ({ ...(last.scope === scope ? last : {}), scope, error: (error as Error).message }));
      }
      // The next one waits for this one, so a slow PC is never asked twice at once.
      if (live) timer = setTimeout(read, EVERY_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [watching, scope, gatewayFetch]);

  if (!supported) return null;
  const mine = kept.scope === scope ? kept : {};
  return (
    <View>
      <SectionHead title="This PC" />
      {mine.reading ? <Reading reading={mine.reading} /> : null}
      {mine.error ? <Text color="statusDisconnected">{mine.error}</Text> : null}
      {!mine.reading && !mine.error ? (
        <Text color="secondary" variant="caption">{tools.connected ? 'Reading this PC…' : tools.offline}</Text>
      ) : null}
      {mine.reading && (!tools.connected || mine.error) ? (
        <Text color="secondary" variant="caption">Read at {clock(mine.got!)}</Text>
      ) : null}
    </View>
  );
}

function Reading({ reading }: { reading: PcHealth }) {
  const { processor, memory, graphics, programs } = reading;
  return (
    <>
      <View style={styles.card}>
        <Meter name="Processor" words={processor.percent === null ? 'Not known' : `${processor.percent}%`} part={(processor.percent ?? 0) / 100} />
        <Meter name="Memory" words={memoryLine(memory)} part={memory.used / memory.total} />
        {graphics ? (
          <Meter
            name="Graphics"
            words={[graphics.percent === null ? '' : `${graphics.percent}%`, memoryLine(graphics)].filter(Boolean).join(' · ')}
            part={(graphics.percent ?? 0) / 100}
          />
        ) : null}
      </View>
      {programs.length > 0 ? (
        <>
          <Text color="secondary" variant="caption" style={styles.label}>Using the most memory</Text>
          {programs.map((program) => (
            <View key={program.name} style={styles.line}>
              <Text numberOfLines={1} style={styles.name}>{program.name}</Text>
              <Text color="secondary">{sizeOf(program.bytes)}</Text>
            </View>
          ))}
        </>
      ) : null}
    </>
  );
}

function Meter({ name, words, part }: { name: string; words: string; part: number }) {
  const tokens = useTokens();
  return (
    <View accessible accessibilityLabel={`${name}, ${words}`} style={styles.meter}>
      <View style={styles.line}>
        <Text style={styles.name}>{name}</Text>
        <Text color="secondary">{words}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { backgroundColor: tokens.accent, width: `${Math.round(Math.min(1, Math.max(0, part)) * 100)}%` }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 20, padding: 16, gap: 14, backgroundColor: '#ffffff0f' },
  meter: { gap: 6 },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, minHeight: 24 },
  name: { flexShrink: 1 },
  track: { height: 8, borderRadius: 4, backgroundColor: '#ffffff14', overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  label: { marginTop: 14, marginBottom: 6 },
});
