import { CONNECTION_WORDS } from '@/lib/gateway/connection-diagnostics';
import type { CableState, LineView } from '@/lib/gateway/line-state';

import type { RelayEnd, RelayState } from './connection';

/**
 * What pairing through the relay says and draws, for each moment of it. Kept
 * apart from the screen so the words and the order of steps are tested.
 */
export type RelayPairingView = {
  title: string;
  body: string;
  /** The 6-digit code, shown large, only while the PC waits for it. */
  code: string | null;
  busy: boolean;
  /** It cannot go any further: a new code is needed. */
  over: boolean;
  line: Pick<LineView, 'phoneCable' | 'pcCable' | 'pcLit'>;
};

export type PairingStep = 'channel' | 'access' | 'done';
export type PairingSnapshot = { state: RelayState; code: string | null; ended?: RelayEnd };

const AGAIN = 'Show a new code on the PC and scan it.';
const ENDED: Record<RelayEnd, string> = {
  codes: 'Too many wrong codes',
  cancelled: 'Cancelled on the PC',
  expired: 'That code ran out',
};

const line = (phoneCable: CableState, pcCable: CableState, pcLit = false) => ({ phoneCable, pcCable, pcLit });

function step(title: string, body: string, cables: RelayPairingView['line'], busy = true): RelayPairingView {
  return { title, body, code: null, busy, over: false, line: cables };
}

const ended = (title: string): RelayPairingView => ({
  title,
  body: AGAIN,
  code: null,
  busy: false,
  over: true,
  line: line('lit', 'cut'),
});

export function relayPairingView(
  snapshot: PairingSnapshot,
  at: PairingStep = 'channel',
  {
    name = 'Your PC',
    stopped = false,
    unreachable = false,
    error = null,
  }: { name?: string; stopped?: boolean; unreachable?: boolean; error?: string | null } = {},
): RelayPairingView {
  if (at === 'done') {
    return step(
      `${name} is with you`,
      'It works from anywhere now, and the relay can’t read what passes through it.',
      line('lit', 'lit', true),
      false,
    );
  }
  if (error) return { ...ended('Pairing didn’t finish'), body: error };
  if (snapshot.ended) return ended(ENDED[snapshot.ended]);
  if (snapshot.state === 'refused') return ended('Your PC did not accept this phone');
  if (stopped || snapshot.state === 'closed') return ended('Pairing stopped');
  if (at === 'access') return step('Finishing up', 'Asking your PC for this phone’s access.', line('lit', 'trying'));
  switch (snapshot.state) {
    case 'connecting':
      return unreachable
        ? step('Can’t reach the relay', CONNECTION_WORDS.relayUnreachable, line('cut', 'off'), false)
        : step('Reaching the relay', 'Connecting to your relay.', line('trying', 'off'));
    case 'waiting':
      return step(
        'Waiting for your PC',
        'Keep the pairing page open on the PC and make sure the Gate is running.',
        line('lit', 'trying'),
      );
    case 'confirm':
      return {
        ...step(
          'Type this on your PC',
          'The pairing page is waiting for it. If you didn’t start this, cancel.',
          line('lit', 'trying'),
          false,
        ),
        code: snapshot.code,
      };
    case 'ready':
      return step('Connected', 'Your PC confirmed this phone.', line('lit', 'trying'));
    case 'handshaking':
    default:
      return step('Securing the connection', 'Setting up encryption with your PC.', line('lit', 'trying'));
  }
}
