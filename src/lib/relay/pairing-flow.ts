import type { RelaySnapshot } from './connection';

/**
 * What the relay pairing screen says, for each state of the connection. Kept
 * apart from the screen so the words and the order of steps are tested.
 */
export type RelayPairingView = {
  title: string;
  body: string;
  /** The 6-digit code, shown large, only while the PC waits for it. */
  code: string | null;
  busy: boolean;
};

export function relayPairingView(snapshot: Pick<RelaySnapshot, 'state' | 'code'>, step: 'channel' | 'access' | 'done' = 'channel'): RelayPairingView {
  if (step === 'access') {
    return { title: 'Finishing up', body: 'Asking your PC for this phone’s access.', code: null, busy: true };
  }
  if (step === 'done') return { title: 'Paired', body: 'Opening your Gate.', code: null, busy: true };
  switch (snapshot.state) {
    case 'connecting':
      return { title: 'Reaching the relay', body: 'Connecting to your relay.', code: null, busy: true };
    case 'waiting':
      return {
        title: 'Waiting for your PC',
        body: 'Your PC is not on the relay yet. Keep the pairing page open on the PC and make sure the Gate is running.',
        code: null,
        busy: true,
      };
    case 'handshaking':
      return { title: 'Securing the connection', body: 'Setting up encryption with your PC.', code: null, busy: true };
    case 'confirm':
      return {
        title: 'Type this code on your PC',
        body: 'Enter it on the PC’s pairing page. If the PC asks for a different code, or you did not start this, cancel.',
        code: snapshot.code,
        busy: false,
      };
    case 'ready':
      return { title: 'Connected', body: 'Your PC confirmed this phone.', code: null, busy: true };
    case 'refused':
      return {
        title: 'Your PC did not accept this phone',
        body: 'Start pairing again from the PC’s pairing page and scan the new code.',
        code: null,
        busy: false,
      };
    case 'closed':
    default:
      return { title: 'Pairing stopped', body: 'Scan the code on your PC again to start over.', code: null, busy: false };
  }
}
