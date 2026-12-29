import * as DocumentPicker from 'expo-document-picker';
import { File as PhoneFile } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

/** The Gate's own limit (`MAX_UPLOAD_BYTES`); said here before anything is read. */
export const MAX_SEND_BYTES = 25 * 1024 * 1024;

export type Picked = { name: string; size: number; read: () => Promise<Uint8Array> };

/** The PC's own refusal, in its words. Anything else leaves unknown whether it arrived. */
export class SendRefused extends Error {}

/** On the web the picker hands over the file itself; on a phone, where it put a copy. */
function picked(name: string, uri: string, size: number | undefined, web?: Blob): Picked {
  return {
    name,
    size: size ?? web?.size ?? new PhoneFile(uri).size ?? 0,
    read: async () => (web ? new Uint8Array(await web.arrayBuffer()) : new PhoneFile(uri).bytes()),
  };
}

export async function pickFile(): Promise<Picked | null> {
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, base64: false });
  if (result.canceled) return null;
  const [asset] = result.assets;
  return picked(asset.name, asset.uri, asset.size, asset.file);
}

export async function pickPhoto(): Promise<Picked | null> {
  // Full quality: this is a copy for the PC, not a picture for a model to read.
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled) return null;
  const [asset] = result.assets;
  const kind = asset.mimeType?.split('/')[1]?.replace('jpeg', 'jpg') ?? 'jpg';
  return picked(asset.fileName || `photo.${kind}`, asset.uri, asset.fileSize, asset.file);
}

export async function sendToFolder(
  gatewayFetch: (path: string, init?: RequestInit) => Promise<Response>,
  environmentId: string,
  name: string,
  bytes: Uint8Array,
  signal: AbortSignal,
): Promise<{ name: string; folder: string }> {
  const id = environmentId.replace(/^folder:/, '');
  const response = await gatewayFetch(`/v1/folders/${id}/files?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: bytes as unknown as BodyInit,
    signal,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new SendRefused(body?.error?.message ?? 'The PC did not take it.');
  return body as { name: string; folder: string };
}
