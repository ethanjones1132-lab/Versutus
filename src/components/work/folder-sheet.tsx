/** "Work in": choose the folder a new chat works in. */
import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BaseSheet } from '@/components/ui/BaseSheet';
import type { WorkFolder } from '@/lib/work/work';
import { AMBER, DIM } from '@/components/work/tokens';

export type FolderSheetProps = {
  visible: boolean;
  bot: string;
  folders: WorkFolder[];
  /** The chosen folder id; null means the usual folder. */
  value?: string | null;
  onChoose: (id: string | null) => void;
  onClose: () => void;
  onAdd?: () => void;
};

export const FolderSheet = memo(function FolderSheet({
  visible, bot, folders, value = null, onChoose, onClose, onAdd,
}: FolderSheetProps) {
  const rows = folders.length > 0 ? folders : [{ id: null, name: 'Usual folder', path: '', there: true, chats: 0 }];
  return (
    <BaseSheet visible={visible} onClose={onClose} title="Work in" note={`${bot} reads and changes files here`}>
      <View style={styles.list}>
            {rows.map((folder) => {
              const chosen = folder.id === value;
              const missing = !folder.there;
              return (
                <Pressable
                  key={folder.id ?? 'usual'}
                  onPress={() => !missing && onChoose(folder.id)}
                  disabled={missing}
                  accessibilityRole="button"
                  accessibilityLabel={`Works in ${folder.name}. Change folder.`}
                  accessibilityState={{ selected: chosen, disabled: missing }}
                  style={[styles.row, chosen && styles.chosen]}
                >
                  <Text style={styles.icon}>▣</Text>
                  <View style={styles.body}>
                    <Text style={[styles.name, chosen && styles.nameChosen]} numberOfLines={1}>
                      {folder.name}
                    </Text>
                    <Text style={[styles.path, missing && styles.missing]} numberOfLines={1}>
                      {missing ? 'Not on this PC any more' : folder.path || 'The usual folder'}
                    </Text>
                  </View>
                  {chosen ? <View style={styles.tick}><Text style={styles.tickText}>✓</Text></View> : null}
                </Pressable>
              );
            })}
          </View>
          {onAdd ? (
            <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add a folder" style={styles.add}>
              <Text style={styles.addText}>+  Add a folder</Text>
            </Pressable>
          ) : null}
      <Text style={styles.note}>Bots can only work in folders you add.</Text>
    </BaseSheet>
  );
});

const styles = StyleSheet.create({
  list: { gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 66, paddingHorizontal: 12 },
  chosen: { minHeight: 78, marginTop: 14, marginBottom: 8, borderRadius: 22, backgroundColor: '#8B7CFF2b' },
  icon: { fontSize: 20, color: '#a4a8b4', width: 28, textAlign: 'center' },
  body: { flex: 1 },
  name: { fontSize: 16.5, color: '#e9ebf1' },
  nameChosen: { fontFamily: 'InstrumentSerif_Regular', fontSize: 25 },
  path: { fontSize: 14, color: '#a4a8b4', marginTop: 2 },
  missing: { color: AMBER },
  tick: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#8B7CFF', alignItems: 'center', justifyContent: 'center' },
  tickText: { color: '#0b0b12', fontWeight: '700', fontSize: 16 },
  add: { minHeight: 48, paddingHorizontal: 12, justifyContent: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#ffffff12' },
  addText: { fontSize: 16, color: '#e9ebf1' },
  note: { fontSize: 13, color: DIM, marginTop: 8, marginBottom: 24, textAlign: 'center' },
});
