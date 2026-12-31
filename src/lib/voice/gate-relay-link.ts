import type { RelaySocket } from '@/lib/relay/connection';
import { isRelayUrl, relayClientFor } from '@/lib/relay/registry';
import { sanitizeHeaderValue } from '@/lib/gateway/http-transport';

import type { HandsfreeVoiceModule } from '../../../modules/handsfree-voice/src/HandsfreeVoiceModule';

/**
 * The call's audio link for a Gate reached through the relay. Its address
 * exists only inside this app, so the native socket cannot dial it: the native
 * side still captures and plays, and its frames travel the app's encrypted
 * relay channel instead. Every other Gate keeps the native socket.
 */

export type GateLinkModule = Pick<
  HandsfreeVoiceModule,
  'startGateMedia' | 'takeGateFrames' | 'gateLinkOpened' | 'gateLinkText' | 'gateLinkAudio' | 'gateLinkClosed'
>;

type Options = Parameters<HandsfreeVoiceModule['startGateMedia']>[0];

let links = 0;

export async function startGateMediaOver(module: GateLinkModule, options: Options): Promise<boolean> {
  const address = options.url.replace(/^ws(s?):/i, 'http$1:');
  if (!isRelayUrl(address)) return module.startGateMedia(options);
  // A build without the bridge cannot carry this link at all.
  if (!module.takeGateFrames) return false;
  const client = await relayClientFor(address);
  if (!client) return false;
  links += 1;
  const linkId = `link-${Date.now()}-${links}`;
  if (!(await module.startGateMedia({ ...options, linkId }))) return false;
  const socket = client.openSocket(
    `${address}${address.includes('?') ? '&' : '?'}voiceSessionId=${encodeURIComponent(options.voiceSessionId)}`,
    { authorization: `Bearer ${sanitizeHeaderValue(options.token)}` },
    {
      onOpen: () => module.gateLinkOpened?.(linkId),
      onText: (text) => module.gateLinkText?.(linkId, text),
      onData: (data) => module.gateLinkAudio?.(linkId, data),
      onClose: (code, reason) => module.gateLinkClosed?.(linkId, code, reason),
    },
  );
  void carryOut(module, linkId, socket);
  return true;
}

/**
 * The phone's frames, asked for in turn. Native answers each request when it
 * has something to send, so no frame rides an event that could be dropped.
 */
async function carryOut(module: GateLinkModule, linkId: string, socket: RelaySocket): Promise<void> {
  try {
    for (;;) {
      const batch = await module.takeGateFrames!(linkId);
      for (const frame of batch.frames ?? []) socket.send(frame);
      if (batch.closed) {
        socket.close(batch.code, batch.reason);
        return;
      }
    }
  } catch {
    socket.close(1000, 'audio link ended');
  }
}
