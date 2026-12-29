/** What `GET /v1/system/health` answers. A part the PC cannot say is null or missing from the list. */
export type PcHealth = {
  at: number;
  processor: { percent: number | null };
  memory: { used: number; total: number };
  graphics: { name: string; percent: number | null; used: number; total: number } | null;
  programs: { name: string; bytes: number }[];
};

const GIB = 1024 ** 3;

/** One decimal under 100 GB; whole megabytes under one, and kilobytes under that. */
export function sizeOf(bytes: number): string {
  if (bytes < 1024 ** 2) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < GIB) return `${Math.round(bytes / 1024 ** 2)} MB`;
  const size = bytes / GIB;
  return `${size < 100 ? Number(size.toFixed(1)) : Math.round(size)} GB`;
}

export function memoryLine({ used, total }: { used: number; total: number }): string {
  const whole = sizeOf(total);
  const part = sizeOf(used);
  // "41 of 64 GB": the unit is said once when both share it.
  return whole.endsWith(part.slice(-2)) ? `${part.slice(0, -3)} of ${whole}` : `${part} of ${whole}`;
}
