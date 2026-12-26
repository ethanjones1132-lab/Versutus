import type { ConnectionStatus } from '@/lib/gateway/types';

/**
 * The roster's serif greeting, by the operator's local hour. Past ten it
 * stops pretending it is still evening.
 */
export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  if (hour >= 17 && hour < 22) return 'Good evening';
  return 'Working late';
}

/** Why nothing can be said about a Gate that is not connected. No full stop. */
export function awayLine(gatewayName: string, status: ConnectionStatus): string {
  if (status === 'connecting' || status === 'reconnecting') return `Reaching ${gatewayName}…`;
  if (status === 'pairing') return `${gatewayName} is waiting for this phone to be approved`;
  return `${gatewayName} is offline`;
}

/**
 * The one quiet line under the greeting: which Gate this is and whether the
 * team behind it can take work. Plain words — never a protocol state name.
 *
 * The count leads with the Bots that are set up, not with the roster's size: a
 * Gate with two dozen profiles and eight working Bots should open on "8 Bots
 * ready", with the ones needing setup as a short tail. Nobody has to subtract.
 */
export function gateLineFor(input: {
  gatewayName: string;
  status: ConnectionStatus;
  /** Bots that can route right now. */
  readyBots: number;
  /** Every Bot the roster knows, routable or not. */
  totalBots: number;
  hermesDown?: boolean;
}): string {
  const { gatewayName, status, readyBots, totalBots } = input;
  if (status !== 'connected') {
    const line = awayLine(gatewayName, status);
    return status === 'disconnected' ? `${line} — messages will wait` : line;
  }
  if (input.hermesDown) return 'Hermes is down';
  if (totalBots === 0) return `${gatewayName} is connected`;
  if (readyBots === totalBots) {
    return totalBots === 1 ? `${gatewayName} · your Bot is ready` : `${gatewayName} · all ${totalBots} Bots ready`;
  }
  const waiting = Math.max(0, totalBots - readyBots);
  const ready = `${readyBots} Bot${readyBots === 1 ? '' : 's'} ready`;
  const tail = waiting === 1 ? '1 needs setup' : `${waiting} need setup`;
  return `${gatewayName} · ${ready} · ${tail}`;
}
