import { useRef, useState } from 'react';
import { Modal, ScrollView, Switch, View, Pressable } from 'react-native';
import { BaseSheet, Button, ConfirmSheet, Icon, Screen, Text } from '@/components/ui';
import { Wash } from '@/components/material/wash';
import { FilesPane, type FilesPaneHandle } from '@/components/terminal/files-pane';
import { useGateway } from '@/context/gateway-provider';
import { useTools } from '@/context/tools-provider';
import { useTokens } from '@/hooks/use-tokens';
import { useDeskWork } from '@/hooks/use-desk-work';
import { useRecentFiles } from '@/lib/files/recents';
import type { FileLocation } from '@/lib/files/client';
import { since } from '@/lib/tools/buttons';
import { AddFolder } from './button-sheet';
import { SectionHead } from './section-head';
import { SendSheet } from './send-sheet';
import { SHEET_PAD } from './tool-controls';
import { useFrontBot } from './use-front-bot';
export function FilesSection() {
  const scope = useTools().scope;
  // A Gate switch remounts the whole section: the browser, the folder sheet, any
  // open file or `start` location belong to one Gate and never carry over.
  return <FilesBody key={scope} />;
}
function FilesBody() {
  const { gatewayFetch, setFolderChats, activeManifest } = useGateway();
  const tokens = useTokens();
  const t = useTools();
  const { tone } = useFrontBot();
  const [page, show] = useState<{ start?: FileLocation; newFile?: boolean }>();
  const [folders, manage] = useState(false),
    [remove, confirm] = useState<string>(),
    [error, fail] = useState('');
  // Null on a Gate that cannot read PC work: no switch, and today's words.
  const work = useDeskWork(folders);
  const [switched, setSwitched] = useState<Record<string, boolean>>({});
  const allowChats = (id: string, on: boolean) => {
    fail('');
    setSwitched((all) => ({ ...all, [id]: on }));
    void setFolderChats(id, on).catch((e: Error) => {
      setSwitched((all) => ({ ...all, [id]: !on }));
      fail(e.message);
    });
  };
  // A Gate that cannot take a file has no button for it.
  const takesFiles = t.supportsFolders && !!activeManifest?.endpoints?.folderUpload;
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState('');
  const pane = useRef<FilesPaneHandle>(null);
  const done = () => show(undefined);
  const recent = useRecentFiles(t.scope);
  const open = (options: { start?: FileLocation; newFile?: boolean }) =>
    t.connected ? (fail(''), show(options)) : fail(t.offline);
  return (
    <>
      <SectionHead
        title="Files"
        link={
          t.supportsFolders
            ? {
                label: 'My folders',
                color: tone.from,
                onPress: () => {
                  fail('');
                  manage(true);
                },
              }
            : undefined
        }
      />
      {recent.error && <Text color="statusDisconnected">Couldn’t read recent files.</Text>}
      {recent.rows.slice(0, 3).map((f) => (
        <Pressable
          accessibilityRole="button"
          key={JSON.stringify(f.location)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 64 }}
          onPress={() => open({ start: f.location })}
        >
          <Icon name={{ ios: 'doc', android: 'description', web: 'description' }} color="accent" />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1}>{f.name}</Text>
            <Text color="secondary" variant="caption" numberOfLines={1}>
              {f.folder} · Opened {since(f.at)}
            </Text>
          </View>
        </Pressable>
      ))}
      {!!error && !folders && <Text color="statusDisconnected">{error}</Text>}
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
        <Button label="Browse" variant="secondary" style={{ flex: 1 }} onPress={() => open({})} />
        <Button
          label="New file"
          variant="secondary"
          style={{ flex: 1 }}
          onPress={() => open({ newFile: true })}
        />
      </View>
      {/* Its own line: three keys across a phone cut the words short. */}
      {takesFiles ? (
        <Button
          label="Send to PC"
          variant="secondary"
          style={{ marginTop: 10 }}
          onPress={() => {
            if (!t.connected) return fail(t.offline);
            fail('');
            setSent('');
            setSending(true);
          }}
        />
      ) : null}
      {sent ? (
        <View accessibilityLiveRegion="polite">
          <Text color="secondary" variant="caption">{sent}</Text>
        </View>
      ) : null}
      {sending && (
        <SendSheet
          tone={tone}
          onClose={() => setSending(false)}
          onSent={(line) => {
            setSent(line);
            setSending(false);
          }}
        />
      )}
      {folders && (
        <BaseSheet flush title="My folders" tone={tone} visible onClose={() => manage(false)}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 12, paddingHorizontal: SHEET_PAD, paddingBottom: 20 }}
          >
            <Text color="secondary">
              {work
                ? 'Your tools use these folders. A Bot can work in one only when you switch it on.'
                : 'Only your tools use these folders. Adding one gives no Bot access to it.'}
            </Text>
            {t.mine.map((f) => {
              const id = f.environmentId.replace(/^folder:/, '');
              const on = switched[id] ?? Boolean(work?.folders.some((folder) => folder.id === id));
              return (
                <View key={f.path}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <View style={{ flex: 1 }}>
                      <Text>{f.label}</Text>
                      <Text color="secondary" variant="caption">
                        {f.path}
                      </Text>
                    </View>
                    <Button variant="ghost" label="Remove" size="sm" colors={{ fill: 'transparent', ink: tone.from }} onPress={() => confirm(f.path)} />
                  </View>
                  {work ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48 }}>
                      <Text color="secondary" variant="caption" style={{ flex: 1 }}>
                        Chats can work here
                      </Text>
                      <Switch
                        accessibilityLabel={`Chats can work here, ${f.label}`}
                        value={on}
                        onValueChange={(next) => allowChats(id, next)}
                        trackColor={{ true: tone.from, false: tokens.controlTrackOff }}
                        thumbColor={tokens.textPrimary}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
            {!!(error || t.folderError) && <Text color="statusDisconnected">{error || t.folderError}</Text>}
            <AddFolder />
          </ScrollView>
          <ConfirmSheet quiet
            visible={!!remove}
            title="Remove from My folders?"
            message="Nothing on your PC will be deleted. Buttons that use this folder will need another one."
            confirmLabel="Remove"
            onCancel={() => confirm(undefined)}
            onConfirm={() => {
              if (remove) void t.changeFolders(remove, true).catch((e) => fail(e.message));
              confirm(undefined);
            }}
          />
        </BaseSheet>
      )}
      {page && (
        <Modal visible onRequestClose={() => (pane.current ? pane.current.back(done) : done())}>
          {/* Lit as Tools is, the page this one opens from. */}
          <Screen ambient={false}>
            <Wash ink={tone} at="50% 40%" reach="110% 40%" strength={0.46} />
            <FilesPane
              ref={pane}
              onClose={done}
              tone={tone.from}
              key={t.scope}
              gatewayFetch={gatewayFetch}
              connected={t.connected}
              scope={t.scope}
              mine={t.mine}
              {...page}
            />
          </Screen>
        </Modal>
      )}
    </>
  );
}
