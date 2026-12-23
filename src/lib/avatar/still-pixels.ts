const STORED = [96, 160, 256, 384] as const;

/** The stored size an icon of `px` pixels is drawn from: the next one up, so it is never enlarged. */
export function stillPixels(px: number): (typeof STORED)[number] {
  return STORED.find((size) => size >= px) ?? 384;
}
