/**
 * What a phone attached to a turn, for agent backends that are not an OpenAI
 * endpoint. The app sends OpenAI-shaped parts (an `image_url` data URL, or a
 * `file` with a filename and raw base64); each CLI wants something else, and
 * some can only be handed a path on this computer.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** Saved copies are kept long enough for a session to be resumed. */
const KEEP_MS = 7 * 24 * 60 * 60_000;
const NAME_LIMIT = 100;

const MIME_BY_EXTENSION = {
  csv: 'text/csv',
  json: 'application/json',
  md: 'text/markdown',
  pdf: 'application/pdf',
  txt: 'text/plain',
  xml: 'application/xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
};

const EXTENSION_BY_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic' };

const DATA_URL = /^data:([^;,]+)(?:;[^;,]+)*;base64,(.*)$/s;

export function defaultAttachmentRoot() {
  return join(tmpdir(), 'versutus-attachments');
}

/** True for a media type an agent can be given as text rather than bytes. */
export function isTextMime(mime) {
  return /^text\//.test(mime) || mime === 'application/json' || mime === 'application/xml';
}

/** An attachment as the data URL it arrived as, or would have. */
export function attachmentUri(attachment) {
  return `data:${attachment.mime};base64,${attachment.data}`;
}

function invalid(message) {
  const error = new Error(message);
  error.code = 'attachment_invalid';
  error.status = 400;
  return error;
}

function mimeForName(name) {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return MIME_BY_EXTENSION[extension] ?? 'application/octet-stream';
}

/**
 * The turn's attachments as `{ kind, name, mime, data }`, images first. `data`
 * is base64. A part that does not carry its own bytes is refused: dropping it
 * would have the agent answer about something it was never shown.
 */
export function readAttachments({ images, files } = {}) {
  const read = [];
  for (const [index, image] of (images ?? []).entries()) {
    const match = DATA_URL.exec(image?.image_url?.url ?? '');
    if (!match) throw invalid('An attached image did not arrive as image data.');
    const mime = match[1].toLowerCase();
    read.push({ kind: 'image', name: `image-${index + 1}.${EXTENSION_BY_MIME[mime] ?? 'img'}`, mime, data: match[2] });
  }
  for (const file of files ?? []) {
    const name = String(file?.file?.filename ?? 'file');
    const raw = String(file?.file?.file_data ?? '');
    const match = DATA_URL.exec(raw);
    const data = match ? match[2] : raw;
    if (!data) throw invalid(`The attached file "${name}" arrived empty.`);
    read.push({ kind: 'file', name, mime: match ? match[1].toLowerCase() : mimeForName(name), data });
  }
  return read;
}

/** A filename that stays a filename on Windows and everywhere else. */
function safeName(name) {
  const base = String(name).split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(-NAME_LIMIT);
  if (!cleaned) return 'file';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

async function prune(root, now) {
  const entries = await readdir(root).catch(() => []);
  await Promise.all(entries.map(async (entry) => {
    const path = join(root, entry);
    const info = await stat(path).catch(() => null);
    if (info && now - info.mtimeMs > KEEP_MS) await rm(path, { recursive: true, force: true }).catch(() => {});
  }));
}

/**
 * Write attachments into a folder of their own under `root`, outside every
 * workspace, and return `{ directory, files: [{ name, mime, kind, path }] }`.
 */
export async function saveAttachments(attachments, { root = defaultAttachmentRoot(), now = Date.now() } = {}) {
  const base = resolve(root);
  await mkdir(base, { recursive: true, mode: 0o700 });
  await prune(base, now);
  const directory = join(base, randomUUID());
  await mkdir(directory, { mode: 0o700 });
  const taken = new Set();
  const files = [];
  for (const attachment of attachments) {
    let name = safeName(attachment.name);
    for (let copy = 2; taken.has(name.toLowerCase()); copy += 1) name = `${copy}-${safeName(attachment.name)}`;
    taken.add(name.toLowerCase());
    const path = join(directory, name);
    await writeFile(path, Buffer.from(attachment.data, 'base64'), { mode: 0o600, flag: 'wx' });
    files.push({ name, mime: attachment.mime, kind: attachment.kind, path });
  }
  return { directory, files };
}

/** The lines added to a prompt so the agent opens what was attached. */
export function attachmentNote(files) {
  if (files.length === 0) return '';
  return ['Attached from my phone, saved on this computer. Read them before answering:', ...files.map((file) => `- ${file.path}`)]
    .join('\n');
}

/** The caption and the note as one prompt; either half may be absent. */
export function withAttachmentNote(text, files) {
  return [text, attachmentNote(files)].filter(Boolean).join('\n\n');
}
