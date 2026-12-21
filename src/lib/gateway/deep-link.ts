// ─── What a link into the app means ───────────────────────────────
// `GatewayDeepLinkRouter` used to decide this in place: a path compared
// against two literals, with the query normalized beside it. The vocabulary
// is what FUTURE-ITEMS item 8 compounds on — "one router, many entrances" —
// so it lives here as a fold a case can call, and the router keeps only the
// moving parts: navigate, open, ask for the surface.
//
// Three targets today. An `add` link prefills the add-gateway sheet (the
// shipped `versutus://add?url=…` pairing link). A `chat` link opens one Bot's
// Bot Chat, which is the vocabulary a donated Siri / Android shortcut will
// address; the Bot rides the `bot` query param. A `compose` link carries a
// shared text into the Chat composer as a draft, never as a send, and may
// name the Bot it is addressed to — the internal handoff item 5's share
// paths hand a shared text to.

/**
 * A parsed link's query, as expo-linking hands it over: a repeated param
 * arrives as an array and an absent one as undefined.
 */
export type DeepLinkQuery = Record<string, undefined | string | string[]>;

/**
 * The engines a call link may name. The same ids as `AppSettings.voiceEngine`,
 * the chooser and `voice.session.start` (§4.4).
 */
export type DeepLinkCallEngine = 'auto' | 'local' | 'codex' | 'phone';

/**
 * Where a link lands. `add` carries the sheet's own params verbatim; `chat`
 * names the Bot whose Bot Chat opens; `compose` carries a shared text into
 * the composer, addressed to a Bot when the link names one; `call` opens a
 * Bot Chat and asks for a call, with `autoStart` true only when the link
 * carries a valid-looking signature (§4.4).
 */
export type DeepLinkTarget =
  | { kind: 'add'; params: Record<string, string> }
  | { kind: 'relay'; params: Record<string, string> }
  | { kind: 'chat'; botId: string }
  | { kind: 'activity' }
  | { kind: 'compose'; text: string; botId?: string }
  | {
      kind: 'call';
      botId?: string;
      engine: DeepLinkCallEngine;
      autoStart: boolean;
      signature?: { ts: number; sig: string };
    };

const CALL_ENGINES: readonly DeepLinkCallEngine[] = ['auto', 'local', 'codex', 'phone'];

/**
 * The link that opens one Bot's Bot Chat — `versutus://chat?bot=<id>` — which is
 * the inverse of the `chat` case [deepLinkTarget] answers, so a link built here
 * is always one the shipped router opens. The ongoing call notification's tap
 * is the producer: a call belongs to a thread, and this is how that thread
 * travels to the native side.
 *
 * A thread with no Bot (the configurable surface) has no link of this kind, so
 * it answers undefined and the caller keeps its own fallback rather than
 * naming a thread this vocabulary cannot address.
 */
export function botChatLink(botId: string | undefined): string | undefined {
  const id = (botId ?? '').trim();
  return id ? `versutus://chat?bot=${encodeURIComponent(id)}` : undefined;
}

/**
 * The engine a call link NAMES, or undefined when it names none this app
 * knows. A call link always answers with an engine, so `callEngine` below folds
 * absence to `auto`; a caller that must tell "names auto" from "names nothing"
 * reads it here. The sheet's one-call override is that caller (VS-078): a link
 * naming an engine selects it for the call it opens, while a link naming none
 * — the launcher shortcut, the widget's signed start — asks for a call and
 * leaves the engine to the operator's stored preference.
 */
export function namedCallEngine(query: DeepLinkQuery): DeepLinkCallEngine | undefined {
  const value = firstValue(query.engine);
  return (CALL_ENGINES as readonly string[]).includes(value ?? '')
    ? (value as DeepLinkCallEngine)
    : undefined;
}

/** An absent or unknown engine is `auto`, never a guessed one. */
function callEngine(value: string | undefined): DeepLinkCallEngine {
  return namedCallEngine({ engine: value }) ?? 'auto';
}

/** The first value of a repeated param, or undefined when the link carries none. */
function firstValue(value: undefined | string | string[]): string | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first : undefined;
}

/**
 * Read a link's path and query into the one thing it asks for, or null when
 * it asks for nothing this app knows: an unrecognized path, or a `chat` with
 * no Bot in it, is a no-op rather than a guess at the nearest thread.
 *
 * The path is matched without its leading slashes and is otherwise exact —
 * the vocabulary the README and the pairing flow hand out has no other
 * spelling, so a case variant or a trailing slash is not a target.
 *
 * An `add` target's params are the link's own query minus every param that
 * is not a non-empty string, which is what the add sheet already prefills
 * from. A `chat` target's Bot id is trimmed, so a link built by hand with
 * padding still names the Bot it means.
 *
 * A `compose` target needs a text: a link carrying none, an empty one, or one
 * that is only whitespace asks for nothing to prefill and is a no-op, the same
 * as a `chat` with no Bot. The text itself is carried as the link spelled it —
 * shared content is untrusted input and this fold does not re-word it, the
 * rule the spoken draft states — and its Bot, when the link names one, is
 * trimmed exactly as a `chat` target trims it. A `compose` link naming no Bot
 * is still a target: its draft belongs to the surface already up.
 */
export function deepLinkTarget(
  path: string | null | undefined,
  query: DeepLinkQuery,
): DeepLinkTarget | null {
  const normalized = (path ?? '').replace(/^\/+/, '');

  if (normalized === 'add' || normalized === 'gateway/add') {
    const params: Record<string, string> = {};
    for (const [key, value] of Object.entries(query)) {
      const first = firstValue(value);
      if (first !== undefined && first.length > 0) params[key] = first;
    }
    return { kind: 'add', params };
  }

  // A relay link comes from the QR code on the PC's own pairing page: where
  // the relay is, the Gate's public key, a pairing id, and the Gate's
  // single-use code. None of it grants access by itself; the pairing screen
  // shows a code the operator must type on the PC before anything passes.
  if (normalized === 'relay') {
    const params: Record<string, string> = {};
    for (const key of ['r', 'k', 'p', 'c']) {
      const first = firstValue(query[key]);
      if (first !== undefined && first.length > 0) params[key] = first;
    }
    return params.r && params.k && params.p ? { kind: 'relay', params } : null;
  }

  // An activity link (the Home widget's routine-tally row is the one producer)
  // asks for the scheduled-work surface and names nothing else, so it carries
  // no query of its own — an unrecognized spelling (`ACTIVITY`, a trailing
  // slash) is still a no-op, the same rule every path here follows.
  if (normalized === 'activity') {
    return { kind: 'activity' };
  }

  if (normalized === 'chat') {
    const botId = (firstValue(query.bot) ?? '').trim();
    return botId ? { kind: 'chat', botId } : null;
  }

  if (normalized === 'compose') {
    const text = firstValue(query.text);
    if (text === undefined || !text.trim()) return null;
    const botId = (firstValue(query.bot) ?? '').trim();
    return botId ? { kind: 'compose', text, botId } : { kind: 'compose', text };
  }

  if (normalized === 'call') {
    // Any app or web page can fire a `versutus://` link, so `autoStart` is
    // true only when the link also carries a timestamp and a signature; the
    // native side is what decides whether that signature is real (§4.4).
    const botId = (firstValue(query.bot) ?? '').trim();
    const tsRaw = firstValue(query.ts);
    const sig = firstValue(query.sig);
    // `Number('')` and `Number('  ')` are both 0, which used to make an empty
    // timestamp look like a signed link. Only a real positive epoch is one.
    const ts = tsRaw !== undefined && /^\d+$/.test(tsRaw) ? Number(tsRaw) : Number.NaN;
    const signed = firstValue(query.autoStart) === '1'
      && Number.isFinite(ts)
      && ts > 0
      && typeof sig === 'string'
      && sig.length > 0;
    return {
      kind: 'call',
      ...(botId ? { botId } : {}),
      engine: callEngine(firstValue(query.engine)),
      autoStart: signed,
      ...(signed ? { signature: { ts, sig } } : {}),
    };
  }

  return null;
}

/**
 * The route Expo Router should open for an incoming system link.
 *
 * `versutus://add?…` and `versutus://relay?…` name their target as the URL's
 * HOST, so the router reads them as `/add` and `/relay`, which are not screens:
 * the phone showed "Unmatched Route". Both screens live under `gateway/`. Every
 * other link is returned untouched.
 */
export function systemLinkRoute(path: string): string {
  return path.replace(/^versutus:\/\/(add|relay)\/?(?=[?#]|$)/i, (_, name: string) => `/gateway/${name.toLowerCase()}`);
}

/**
 * What a link the app was opened with asks for. A `versutus://chat?bot=a` URL
 * parses with `chat` as the HOST and no path, while a web address carries it in
 * the path, so the two are read differently before [deepLinkTarget] folds them.
 * The pairing links answer null: [systemLinkRoute] already handed them to
 * Expo Router, and pushing them again would stack a second screen.
 */
export function linkUrlTarget(
  url: string,
  parsed: {
    scheme?: string | null;
    hostname?: string | null;
    path?: string | null;
    queryParams?: DeepLinkQuery | null;
  },
): DeepLinkTarget | null {
  if (systemLinkRoute(url) !== url) return null;
  const path = parsed.scheme === 'versutus'
    ? [parsed.hostname, parsed.path].filter(Boolean).join('/')
    : parsed.path;
  return deepLinkTarget(path, parsed.queryParams ?? {});
}
