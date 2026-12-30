import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { CodeBlock } from '@/components/chat/markdown/code-block';
import { BaseSheet, Button, Icon, Text } from '@/components/ui';
import { useBotRoster } from '@/context/bot-roster-provider';
import { useGateway } from '@/context/gateway-provider';
import { useTools } from '@/context/tools-provider';
import { useAppForeground } from '@/hooks/use-app-foreground';
import { languageFor, readFileToShow } from '@/lib/files/client';
import { canShare, shareFile } from '@/lib/files/share';
import { isSameDay, type MadeFile, madeLine } from '@/lib/tools/made-today';
import { SectionHead } from './section-head';
import { SHEET_PAD } from './tool-controls';

const FIRST = 5;

/** Files that changed while a Bot or tool was working. A Gate that cannot list them has no section. */
export function MadeToday({ active }: { active: boolean }) {
  const scope = useTools().scope;
  const supported = !!useGateway().activeManifest?.endpoints?.filesRecent;
  // Keyed by Gate: what one PC made is never shown, or opened, on another.
  return supported ? <Body key={scope} active={active} /> : null;
}

function Body({ active }: { active: boolean }) {
  const { gatewayFetch } = useGateway();
  const tools = useTools();
  const foreground = useAppForeground();
  const { bots } = useBotRoster();
  const [read, keep] = useState<{ files?: MadeFile[]; at?: number; error?: string }>({});
  const [all, showAll] = useState(false);
  const [open, setOpen] = useState<MadeFile>();
  const watching = active && foreground && tools.connected;

  useEffect(() => {
    if (!watching) return;
    let live = true;
    void (async () => {
      try {
        const response = await gatewayFetch('/v1/files/recent');
        const body = await response.json();
        if (!response.ok) throw new Error(body?.error?.message ?? 'Couldn’t read what changed.');
        if (live) keep({ files: Array.isArray(body.files) ? body.files : [], at: Date.now() });
      } catch (error) {
        if (live) keep((last) => ({ ...last, error: (error as Error).message }));
      }
    })();
    return () => {
      live = false;
    };
  }, [watching, gatewayFetch]);

  const files = read.files ?? [];
  const now = read.at ?? 0;
  const rows = all ? files : files.filter((file) => isSameDay(file.at, now)).slice(0, FIRST);
  const nameOf = (who: string) => bots.find((bot) => bot.id === who)?.displayName ?? who;
  return (
    <View>
      <SectionHead title="Made today" />
      {files.length > 0 ? (
        <Text color="secondary" variant="caption">Files that changed while a Bot or tool was working.</Text>
      ) : null}
      {rows.map((file) => {
        const line = madeLine(nameOf(file.who), file.at, now);
        return (
          <Pressable
            key={`${file.environmentId}|${file.root}|${file.path}`}
            accessibilityRole="button"
            accessibilityLabel={`${file.name}, ${line}`}
            style={styles.row}
            onPress={() => setOpen(file)}
          >
            <Icon name={{ ios: 'doc', android: 'description', web: 'description' }} color="accent" />
            <View style={styles.words}>
              <Text numberOfLines={1}>{file.name}</Text>
              <Text color="secondary" variant="caption">{line}</Text>
            </View>
          </Pressable>
        );
      })}
      {read.files && files.length === 0 ? (
        <Text color="secondary" variant="caption">What changes while a Bot or tool works shows up here.</Text>
      ) : null}
      {files.length > 0 && rows.length === 0 ? <Text color="secondary">Nothing changed today.</Text> : null}
      {read.error ? <Text color="statusDisconnected">{read.error}</Text> : null}
      {!read.files && !read.error ? (
        <Text color="secondary" variant="caption">{tools.connected ? 'Looking…' : tools.offline}</Text>
      ) : null}
      {!all && files.length > rows.length ? <Button label="Show all" variant="ghost" onPress={() => showAll(true)} /> : null}
      {open ? <FileSheet file={open} onClose={() => setOpen(undefined)} /> : null}
    </View>
  );
}

type Shown = Awaited<ReturnType<typeof readFileToShow>>;

function FileSheet({ file, onClose }: { file: MadeFile; onClose: () => void }) {
  const { gatewayFetch } = useGateway();
  const [state, set] = useState<{ shown?: Shown; error?: string; sharable?: boolean }>({});

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const shown = await readFileToShow(gatewayFetch, file);
        const sharable = await canShare();
        if (live) set({ shown, sharable });
      } catch (error) {
        const gone = (error as { status?: number }).status === 404;
        if (live) set({ error: gone ? 'That file is no longer there.' : (error as Error).message });
      }
    })();
    return () => {
      live = false;
    };
  }, [gatewayFetch, file]);

  const { shown, error, sharable } = state;
  const openable = shown?.kind === 'text' || shown?.kind === 'image' ? shown : undefined;
  return (
    <BaseSheet flush title={file.name} visible onClose={onClose}>
      <View style={styles.sheet}>
        {!shown && !error ? <Text color="secondary">Opening…</Text> : null}
        {shown?.kind === 'image' ? (
          <Image
            accessibilityLabel={file.name}
            source={{ uri: `data:${shown.mime};base64,${shown.data}` }}
            contentFit="contain"
            style={styles.picture}
          />
        ) : null}
        {shown?.kind === 'text' ? (
          <ScrollView style={styles.text}>
            <CodeBlock code={shown.text || ' '} language={languageFor(file.path)} />
          </ScrollView>
        ) : null}
        {shown?.kind === 'too_large' ? <Text color="secondary">That is too big to open on the phone.</Text> : null}
        {shown?.kind === 'binary' ? <Text color="secondary">This kind of file can’t be opened on the phone.</Text> : null}
        {error ? <Text color="statusDisconnected">{error}</Text> : null}
        {openable && sharable ? (
          <Button
            label="Share"
            onPress={() => {
              void shareFile(file.name, openable).then((done) => {
                if (!done) set((last) => ({ ...last, error: 'Couldn’t share it.' }));
              });
            }}
          />
        ) : null}
      </View>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 },
  words: { flex: 1 },
  sheet: { gap: 14, paddingHorizontal: SHEET_PAD, paddingBottom: 20 },
  picture: { height: 280, borderRadius: 14 },
  text: { maxHeight: 360 },
});
