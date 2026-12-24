import { useRef, useState } from 'react';
import { Modal, ScrollView, View, Pressable } from 'react-native';
import { BaseSheet, Button, ConfirmSheet, Icon, Screen, Text } from '@/components/ui';
import { FilesPane, type FilesPaneHandle } from '@/components/terminal/files-pane';
import { useGateway } from '@/context/gateway-provider';
import { useTools } from '@/context/tools-provider';
import { useRecentFiles } from '@/lib/files/recents';
import type { FileLocation } from '@/lib/files/client';
import { since } from '@/lib/tools/buttons';
import { AddFolder } from './button-sheet';
import { SectionHead } from './section-head';
import { SHEET_PAD } from './tool-controls';
import { useFrontBot } from './use-front-bot';
export function FilesSection() {
  const scope = useTools().scope;
  // A Gate switch remounts the whole section: the browser, the folder sheet, any
  // open file or `start` location belong to one Gate and never carry over.
  return <FilesBody key={scope} />;
}
function FilesBody() {
  const { gatewayFetch } = useGateway();
  const t = useTools();
  const { tone } = useFrontBot();
  const [page, show] = useState<{ start?: FileLocation; newFile?: boolean }>();
  const [folders, manage] = useState(false),
    [remove, confirm] = useState<string>(),
    [error, fail] = useState('');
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
      {folders && (
        <BaseSheet title="My folders" tone={tone} visible onClose={() => manage(false)}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ gap: 12, paddingHorizontal: SHEET_PAD, paddingBottom: 20 }}
          >
            <Text color="secondary">
              Only your tools use these folders. Adding one gives no Bot access to it.
            </Text>
            {t.mine.map((f) => (
              <View key={f.path} style={{ flexDirection: 'row', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text>{f.label}</Text>
                  <Text color="secondary" variant="caption">
                    {f.path}
                  </Text>
                </View>
                <Button variant="ghost" label="Remove" size="sm" colors={{ fill: 'transparent', ink: tone.from }} onPress={() => confirm(f.path)} />
              </View>
            ))}
            {!!(error || t.folderError) && <Text color="statusDisconnected">{error || t.folderError}</Text>}
            <AddFolder />
          </ScrollView>
          <ConfirmSheet
            visible={!!remove}
            eyebrow=""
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
          <Screen>
            <Button label="Back to Tools" variant="ghost" onPress={() => (pane.current ? pane.current.close(done) : done())} />
            <FilesPane
              ref={pane}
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
