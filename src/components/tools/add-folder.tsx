/** A folder on the PC, typed in by its full path. */
import { useState } from 'react';
import { View } from 'react-native';

import { Text, TextField } from '@/components/ui';
import { useTools } from '@/context/tools-provider';
import type { RunLocation } from '@/lib/tools/buttons';
import { BigButton, field } from './tool-controls';

export function AddFolder({
  picked,
  action = 'Add a folder',
}: {
  picked?: (folder: RunLocation) => void;
  /** What the button under the path says. */
  action?: string;
}) {
  const { changeFolders, connected } = useTools();
  const [path, set] = useState(''),
    [error, fail] = useState(''),
    [busy, wait] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      <TextField
        value={path}
        onChangeText={set}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={'Full folder path on the PC'}
        accessibilityLabel="Folder path"
        style={field}
      />
      {!!error && <Text color="statusDisconnected">{error}</Text>}
      <BigButton
        label={action}
        disabled={!path.trim() || !connected}
        busy={busy}
        onPress={async () => {
          wait(true);
          fail('');
          try {
            const f = await changeFolders(path.trim());
            if (f) picked?.(f);
            set('');
          } catch (e) {
            fail(e instanceof Error ? e.message : 'Couldn’t add that folder.');
          } finally {
            wait(false);
          }
        }}
      />
    </View>
  );
}
