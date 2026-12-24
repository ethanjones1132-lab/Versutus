// What a paired phone has open on this Gate, so that removing the phone ends it
// — also when the removal happened in another process (`cli.mjs pair revoke`),
// which only the token file can tell. The file is looked at while a stream is
// open, or a terminal is waiting for its phone, and read when it has changed.

const CHECK_MS = 2_000;

const isStream = (res) => res.headersSent
  && String(res.getHeader('Content-Type') ?? '').startsWith('text/event-stream');

/**
 * @param {object} options
 * @param {{ activeIfChanged: Function }} options.deviceTokens
 * @param {(deviceId: string) => boolean} options.hasShells  terminals that outlive their stream
 * @param {(deviceId: string) => Promise<void>} options.endDevice
 */
export function createDeviceStreams({ deviceTokens, hasShells, endDevice, intervalMs = CHECK_MS }) {
  const responses = new Map();
  const shellOwners = new Set();
  /** Devices whose key still works, as of the last read. */
  let active = null;
  let timer = null;
  let checking = false;

  function stop() {
    clearInterval(timer);
    timer = null;
  }

  async function check() {
    if (checking) return;
    checking = true;
    try {
      for (const deviceId of shellOwners) if (!hasShells(deviceId)) shellOwners.delete(deviceId);
      if (!responses.size && !shellOwners.size) {
        stop();
        return;
      }
      const open = new Set(shellOwners);
      for (const [deviceId, set] of responses) if ([...set].some(isStream)) open.add(deviceId);
      if (!open.size) return;
      active = (await deviceTokens.activeIfChanged()) ?? active;
      if (!active) return;
      for (const deviceId of open) if (!active.has(deviceId)) await endDevice(deviceId);
    } catch (error) {
      // A locked file or a failed cleanup: the next round tries again.
      console.error(`[gate] could not check for removed phones: ${error?.message ?? error}`);
    } finally {
      checking = false;
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => void check(), intervalMs);
    timer.unref?.();
  }

  return {
    /** Every answer to a device, until it closes. */
    track(deviceId, res) {
      const set = responses.get(deviceId) ?? new Set();
      responses.set(deviceId, set.add(res));
      res.once('close', () => {
        set.delete(res);
        if (!set.size && responses.get(deviceId) === set) responses.delete(deviceId);
      });
      start();
    },
    ownsShell(deviceId) {
      shellOwners.add(deviceId);
      start();
    },
    /** Cut the device's streams; anything else it asked for is still answered. */
    endStreams(deviceId) {
      for (const res of responses.get(deviceId) ?? []) if (isStream(res)) res.destroy();
    },
    stop,
  };
}
