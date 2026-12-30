import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

/** A browser has no share sheet this app can hand a file to. */
export async function canShare(): Promise<boolean> {
  try {
    return Platform.OS !== 'web' && (await Sharing.isAvailableAsync());
  } catch {
    return false;
  }
}

/** A copy of an opened file, in the cache, handed to the phone's share sheet. */
export async function shareFile(
  name: string,
  file: { kind: 'text'; text: string } | { kind: 'image'; data: string; mime: string },
): Promise<boolean> {
  try {
    const copy = new File(Paths.cache, name);
    if (file.kind === 'image') copy.write(file.data, { encoding: 'base64' });
    else copy.write(file.text);
    await Sharing.shareAsync(copy.uri, file.kind === 'image' ? { mimeType: file.mime } : { mimeType: 'text/plain' });
    return true;
  } catch {
    return false;
  }
}
