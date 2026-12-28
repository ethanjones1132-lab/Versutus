/** "Work in", with "Add a folder": what the message box's folder button opens. */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AddFolder } from '@/components/tools/button-sheet';
import { BaseSheet } from '@/components/ui/BaseSheet';
import { Text } from '@/components/ui';
import { useGateway } from '@/context/gateway-provider';
import { folderMemory, type FolderChoice } from '@/lib/work/folder-memory';
import { FolderSheet } from '@/components/work/folder-sheet';

export function FolderChooser({
  botName,
  botKey,
  choice,
  onClose,
}: {
  botName: string;
  botKey: string;
  choice: FolderChoice;
  onClose: () => void;
}) {
  const { activeGateway, setFolderChats, readWork } = useGateway();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const gatewayId = activeGateway?.id;
  const choose = (id: string | null) => {
    if (gatewayId) folderMemory.keepBot(gatewayId, botKey, id);
    onClose();
  };
  const added = async (environmentId: string) => {
    if (!gatewayId) return;
    const id = environmentId.replace(/^folder:/, '');
    try {
      await setFolderChats(id, true);
      // The read is what lists it as allowed, so it comes before the choice.
      await readWork(gatewayId);
      choose(id);
    } catch {
      setError('The folder was added, but chats couldn’t be switched on for it. Try My folders.');
    }
  };
  if (adding) {
    return (
      <BaseSheet visible onClose={onClose} title="Add a folder" note={`${botName} will be able to read and change files in it`}>
        <View style={styles.add}>
          <AddFolder picked={(folder) => void added(folder.environmentId)} />
          {!!error && <Text color="statusDisconnected">{error}</Text>}
        </View>
      </BaseSheet>
    );
  }
  return (
    <FolderSheet
      visible
      bot={botName}
      folders={choice.folders}
      value={choice.value}
      onChoose={choose}
      onClose={onClose}
      onAdd={() => setAdding(true)}
    />
  );
}

const styles = StyleSheet.create({
  add: { gap: 8, paddingBottom: 24 },
});
