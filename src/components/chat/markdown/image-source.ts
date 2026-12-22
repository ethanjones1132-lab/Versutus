/**
 * What a reply's `![](…)` points at. Model output is untrusted, so only raster
 * data, web addresses and file paths are ever drawn.
 */
export type ImageSource =
  | { kind: 'data'; uri: string }
  | { kind: 'web'; uri: string; host: string }
  | { kind: 'file'; path: string }
  | { kind: 'unsupported' };

const RASTER_DATA = /^data:image\/(png|jpe?g|gif|webp);base64,/i;
const WEB = /^https?:\/\/([^/?#]+)/i;
// Two or more letters before the colon: `C:` is a drive, not a scheme.
const SCHEME = /^[a-z][a-z0-9+.-]+:/i;

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function classifyImage(source: string): ImageSource {
  const src = source.trim();
  if (RASTER_DATA.test(src)) return { kind: 'data', uri: src };
  const web = WEB.exec(src);
  // The host after any `user@`, which is what the request really goes to.
  if (web) return { kind: 'web', uri: src, host: web[1].slice(web[1].lastIndexOf('@') + 1) };
  if (/^file:\/\//i.test(src)) return { kind: 'file', path: decoded(src.slice(7)).replace(/^\/([a-z]:)/i, '$1') };
  if (SCHEME.test(src)) return { kind: 'unsupported' };
  return { kind: 'file', path: decoded(src) };
}
