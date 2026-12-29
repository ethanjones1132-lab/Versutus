import type { GatewayProfile } from '@/lib/gateway/types';

type ModelBearing = Pick<GatewayProfile, 'model' | 'backendModels' | 'botModels'>;

/** The fields a model catalog entry can be searched by. */
export type ModelSearchable = { id: string; provider?: string; providerId?: string };

/** How near a match is: the whole name, its start, a word in it, else anywhere. */
function nearness(model: ModelSearchable, typed: string): number {
  const id = model.id.toLowerCase();
  const name = id.slice(id.lastIndexOf('/') + 1);
  if (name === typed) return 0;
  if (name.startsWith(typed)) return 1;
  if (name.split(/[-._:]/).some((part) => part.startsWith(typed))) return 2;
  return id.includes(typed) ? 3 : 4;
}

/**
 * Narrow a model catalog by a free-text query over id and provider, the closest
 * names first. Every word typed has to be somewhere, in any order, and a
 * provider answers to the name the picker shows as well as to its id.
 *
 * Catalogs run to hundreds of entries on some providers, so grouping alone is
 * not enough to find a model by name.
 */
export function filterModels<T extends ModelSearchable>(models: T[], query: string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // Same reference when there is nothing to filter — no needless re-render.
  if (!words.length) return models;
  const typed = words.join('-');
  return models
    .filter((model) => {
      const provider = model.provider ?? model.providerId;
      const said = [model.id, model.provider, model.providerId, provider && providerDisplayName(provider)]
        .join(' ')
        .toLowerCase();
      return words.every((word) => said.includes(word));
    })
    .map((model, at) => ({ model, at, near: nearness(model, typed) }))
    .sort((a, b) => a.near - b.near || a.at - b.at)
    .map((match) => match.model);
}

/**
 * Narrow a catalog to the backend currently routing chat.
 *
 * A Gate's /v1/models flattens every backend's models into one list tagged
 * with backendId; offering them all lets a model tap silently switch backend.
 * Rows with no backendId (direct Hermes /api/model/options, the non-backend
 * branch of the Gate handler) belong to no backend and always stay visible.
 * With no backend selected there is nothing to scope to — return the catalog
 * unchanged, same reference, so memoised pickers do not re-render.
 */
export function scopeModelsToBackend<T extends { backendId?: string }>(
  models: T[],
  selectedBackendId: string | undefined,
): T[] {
  if (!selectedBackendId) return models;
  return models.filter((m) => !m.backendId || m.backendId === selectedBackendId);
}

/**
 * What the picker offers out of a curated catalogue.
 *
 * The Gate flags a row it does not want picked — a provider the host is not
 * signed into, a built-in a configured provider has replaced, an image model, a
 * model that failed its last two turns — with `hidden`, and the phone drops
 * those rows instead of sending the operator to something that refuses. The
 * thread's own pinned model is kept whatever it says: it is what the thread is
 * running on, so hiding it would leave the operator with a lock they cannot see
 * or explain.
 *
 * Identity is compared the way `staleModelPin` and the sheet compare it, so a
 * pin stored as `omen-alpha` still keeps the row filed as
 * `opencode-go/omen-alpha`.
 */
export function visibleModelRows<T extends { id: string; hidden?: boolean }>(
  models: T[],
  pinnedModel: string | undefined,
): T[] {
  // Same reference when the Gate flagged nothing — no needless re-render.
  if (!models.some((model) => model.hidden === true)) return models;
  return models.filter(
    (model) => model.hidden !== true || sameModelId(model.id, pinnedModel),
  );
}

/**
 * Whether two model ids name the same model under different qualification.
 *
 * The picker stores `providerId/modelId` (and Hermes `/api/model/options`
 * already puts a vendor prefix on the model id, so Nous Portal's Laguna
 * becomes `nous/poolside/laguna-xs-2.1:free`). The session and the turn
 * report often drop the outer provider. A raw string compare then claims a
 * swap that never happened.
 *
 * True when the trimmed ids match case-insensitively, or one is the other
 * with extra `provider/` prefixes. Missing either side is not a match —
 * callers that want "unknown" treat empty as a separate case.
 */
export function sameModelId(a?: string | null, b?: string | null): boolean {
  const left = a?.trim().toLowerCase();
  const right = b?.trim().toLowerCase();
  if (!left || !right) return false;
  if (left === right) return true;
  return left.endsWith(`/${right}`) || right.endsWith(`/${left}`);
}

/**
 * Label for a picker row that already sits under a provider section.
 *
 * The send id is `providerId/modelId` and Hermes model ids often carry a
 * second vendor prefix (`nous/poolside/laguna-xs-2.1:free`). Rendering that
 * full slug on one line truncates before the part the operator needs to
 * tell models apart. Drop the section's provider and any remaining path,
 * leaving the model token — `laguna-xs-2.1:free`.
 */
export function modelPickerName(input: {
  id: string;
  modelId?: string;
  providerId?: string;
}): string {
  const raw = (input.modelId ?? input.id).trim();
  if (!raw) return input.id;
  let rest = raw;
  const provider = input.providerId?.trim();
  if (provider) {
    const prefix = `${provider}/`;
    if (rest.toLowerCase().startsWith(prefix.toLowerCase())) {
      rest = rest.slice(prefix.length);
    }
  }
  const slash = rest.lastIndexOf('/');
  if (slash !== -1) rest = rest.slice(slash + 1);
  return rest || input.id;
}

/** One provider entry from Hermes GET /api/model/options. */
export type HermesProviderCatalog = {
  slug?: string;
  id?: string;
  name?: string;
  models?: string[];
  authenticated?: boolean;
};

/** Body of Hermes GET /api/model/options. */
export type HermesModelOptions = {
  providers?: HermesProviderCatalog[] | Record<string, HermesProviderCatalog>;
};

/** One picker row flattened from Hermes /api/model/options. */
export type FlattenedCatalogModel = {
  id: string;
  providerId: string;
  modelId: string;
  provider?: string;
  available: boolean;
  label: string;
};

/**
 * Flatten Hermes `/api/model/options` into picker rows.
 *
 * `/v1/models` is a single `hermes-agent` entry — true to the OpenAI
 * contract, useless for picking. The real catalog is per-provider model
 * lists. Ids stay `providerId/modelId` so Gate `parseQualifiedModel` can
 * split the first slash into `{provider, model}` for the upstream call.
 *
 * `available` follows `authenticated`: an unsigned-in provider's rows
 * stay visible but not selectable, instead of pinning a session that
 * then completes with no assistant content.
 */
export function flattenHermesModelOptions(
  body: HermesModelOptions | null | undefined,
): FlattenedCatalogModel[] {
  if (!body?.providers) return [];
  const providers = Array.isArray(body.providers)
    ? body.providers
    : Object.values(body.providers);
  const models: FlattenedCatalogModel[] = [];
  for (const provider of providers) {
    const providerId = provider.slug ?? provider.id ?? provider.name;
    if (!providerId) continue;
    const available = provider.authenticated !== false;
    const display = provider.name ?? providerId;
    for (const modelId of provider.models ?? []) {
      if (!modelId) continue;
      models.push({
        id: `${providerId}/${modelId}`,
        providerId,
        modelId,
        provider: display,
        available,
        label: `${display} · ${modelId}`,
      });
    }
  }
  return models;
}

/** The model a send should use: Bot pick, else backend memory, else profile. */
export function effectiveModel(
  gateway: ModelBearing | null | undefined,
  selectedBackendId: string | undefined,
  selectedBotId?: string,
): string | undefined {
  if (!gateway) return undefined;
  // A Bot answers as itself. Its model belongs to its Hermes profile — anvil
  // is grok-4.6, ledger is a deepseek on nvidia — so the ONLY thing that may
  // override it is an explicit per-Bot pick. Falling through to the
  // configurable-chat model here would hand every Bot whatever the last
  // untargeted thread happened to use; harmless while Hermes ignored the
  // per-turn model on an open session, and a silent identity swap the moment
  // sessions began being pinned at creation.
  if (selectedBotId) return gateway.botModels?.[selectedBotId];
  if (selectedBackendId) {
    const remembered = gateway.backendModels?.[selectedBackendId];
    // A selected CLI environment owns its default. Falling through to the
    // configurable-chat model would pin a first turn to the wrong model.
    return remembered;
  }
  return gateway.model;
}

/**
 * Records a model choice.
 *
 * Without a Bot: writes `model` and `backendModels` so every send path that
 * still reads `gateway.model` stays correct.
 * With a Bot: writes **only** `botModels` so configurable chat is not stolen
 * (ADR 0014).
 */
export function withSelectedModel<T extends ModelBearing>(
  gateway: T,
  modelId: string,
  selectedBackendId: string | undefined,
  selectedBotId?: string,
): T {
  if (selectedBotId) {
    return {
      ...gateway,
      botModels: { ...(gateway.botModels ?? {}), [selectedBotId]: modelId },
    };
  }
  if (!selectedBackendId) return { ...gateway, model: modelId };
  return {
    ...gateway,
    model: modelId,
    backendModels: { ...(gateway.backendModels ?? {}), [selectedBackendId]: modelId },
  };
}

/**
 * A model pick with the provider that owns it.
 *
 * The provider is saved once per gateway and goes out beside the direct chat's
 * model, so it has to follow every change of that model: the last pick's owner
 * under a new model asks the wrong provider for it. A pick that names no owner
 * keeps the saved one only when it is the same model again. A Bot's pick is its
 * own and touches neither.
 */
export function withPickedModel<T extends ModelBearing & Pick<GatewayProfile, 'providerId'>>(
  gateway: T,
  pick: { modelId: string; providerId?: string },
  selectedBackendId: string | undefined,
  selectedBotId?: string,
): T {
  const picked = withSelectedModel(gateway, pick.modelId, selectedBackendId, selectedBotId);
  if (selectedBotId) return picked;
  const same = sameModelId(effectiveModel(gateway, selectedBackendId), pick.modelId);
  return { ...picked, providerId: pick.providerId?.trim() || (same ? gateway.providerId : undefined) };
}

/** Send-time model payload. Prefer this over reading `gateway.model` directly. */
export function resolveSendModel(
  gateway: ModelBearing | null | undefined,
  selectedBackendId: string | undefined,
  selectedBotId: string | undefined,
): { model?: string } {
  const model = effectiveModel(gateway, selectedBackendId, selectedBotId);
  return model ? { model } : {};
}

/**
 * Re-validate a persisted model pin against a live catalog.
 *
 * The picker locks rows whose provider is not signed in, but that gate only
 * applies while the picker is open. A pin written while its provider was
 * signed in outlives the login: nothing re-reads the catalog on connect, so
 * the next send goes to the dead model and the backend completes the turn
 * with no assistant content.
 *
 * Returns the stale pin and the first entry worth falling back to, or null when
 * the pin is still good — including when the catalog simply does not list it.
 * An absent match proves nothing (an older Hermes can answer a partial
 * catalog), so only an explicit `available: false` on the matching row
 * condemns a pin. Entries without the field at all predate the signal and count
 * as available.
 */
export function staleModelPin(
  catalog: readonly { id: string; available?: boolean; hidden?: boolean; providerId?: string }[],
  pinnedModel: string | undefined,
  options: {
    /**
     * True when the catalogue lists EVERY provider its environment has — a
     * Bot's Hermes catalogue does (`/api/model/options` enumerates configured
     * providers). Only then does a missing provider condemn a pin; a partial
     * catalogue elsewhere still proves nothing.
     */
    providersAuthoritative?: boolean;
  } = {},
): { pinned: string; fallback?: string; reason: 'unavailable' | 'unknown-provider' } | null {
  const pinned = pinnedModel?.trim();
  if (!pinned) return null;
  // A fallback the picker would not offer is not a fallback. `hidden` is the
  // Gate's standing verdict — a signed-out provider, a replaced built-in, an
  // image model, a model that failed its last two turns — so switching the
  // thread onto it moves the pin from a lock it explains to one it cannot.
  const fallbackFor = () =>
    catalog.find(
      (entry) => entry.available !== false && !entry.hidden && !sameModelId(entry.id, pinned),
    )?.id;
  const match = catalog.find((entry) => sameModelId(entry.id, pinned));
  if (match) {
    return match.available === false ? { pinned, fallback: fallbackFor(), reason: 'unavailable' } : null;
  }
  // Absence alone condemns nothing: an older Hermes can answer a partial
  // catalogue. But a pin naming a PROVIDER this catalogue does not have at all
  // cannot run here. On 2026-09-16 a Bot carried "opencode-go/omen-alpha" from
  // the Gate's provider list; its Hermes catalogue has no `opencode-go`, every
  // turn failed, and the pin survived because the model was merely unlisted.
  if (!options.providersAuthoritative) return null;
  const pinnedProvider = providerOf(pinned);
  if (!pinnedProvider) return null;
  const providers = new Set(
    catalog.map((entry) => entry.providerId ?? providerOf(entry.id)).filter((id): id is string => Boolean(id)),
  );
  if (providers.size === 0 || providers.has(pinnedProvider)) return null;
  return { pinned, fallback: fallbackFor(), reason: 'unknown-provider' };
}

/**
 * The system note a repaired (or unrepairable) pin leaves in the thread. The
 * two reasons need different words: an unknown provider is a pin this Bot can
 * never run, not a login that lapsed.
 */
export function stalePinNote(stale: {
  pinned: string;
  fallback?: string;
  reason: 'unavailable' | 'unknown-provider';
}): string {
  const why =
    stale.reason === 'unknown-provider'
      ? 'this Bot has no such provider'
      : 'its provider is not signed in on the host';
  if (!stale.fallback) {
    return stale.reason === 'unknown-provider'
      ? `Pinned model ${stale.pinned} cannot run — ${why}, and its catalogue has no other model to switch to. Pick another model.`
      : `Pinned model ${stale.pinned} cannot run — ${why}, and the catalog has no signed-in model to switch to. Sign in (run hermes model on the host) or pick another model.`;
  }
  return `Pinned model ${stale.pinned} cannot run — ${why}. Switched to ${stale.fallback}.`;
}

/**
 * A provider as a Gate's manifest advertises it, narrowed to what decides
 * whether a model behind it can be pinned.
 */
type ModelProvidingEntry = {
  models?: readonly string[];
  auth?: { state?: string };
  readiness?: { state?: string; code?: string };
};

/**
 * Whether a provider can answer a turn, from what the manifest already says.
 *
 * A disabled provider answers nothing, and one whose credential is missing
 * cannot authenticate a send: pinning its model is the same refusal, one step
 * later. The Gate advertises both facts (`readiness.state`, `auth.state`), so
 * this is a read of its verdict, not a second guess. An entry carrying neither
 * field predates the signal and is not condemned by its absence.
 */
export function providerCanAnswer(provider: ModelProvidingEntry): boolean {
  if (provider.readiness?.state === 'disabled') return false;
  if (provider.auth?.state === 'missing') return false;
  return provider.readiness?.code !== 'missing_credentials'
    && provider.readiness?.code !== 'credential_unreadable';
}

/**
 * The first model in a live catalog a composer may pin, or undefined.
 *
 * Rows marked `available: false` belong to a provider that is not signed in; a
 * pin on one is a pin on a view the picker itself locks. This used to fall back
 * to the first row anyway so a send never carried `model: undefined` -- which
 * traded a named refusal for a pinned model that could only refuse, the exact
 * 409 the composer is supposed to avoid. Nothing available means nothing is
 * pinned.
 */
export function firstAvailableModelId(
  models: readonly { id?: string; available?: boolean }[],
): string | undefined {
  const found = models.find(
    (model) => model.available !== false && typeof model.id === 'string' && model.id.trim().length > 0,
  );
  return found?.id?.trim();
}

/**
 * The model a first connect may pin as a profile's default, or undefined.
 *
 * Only a provider-only Gate needs one: its chats have nowhere else to go. A
 * Gate that fronts backends routes chat through them (Hermes owns its models),
 * and pinning its first PROVIDER model sent every turn that had lost its Bot to
 * that provider instead of Hermes (2026-09-16).
 *
 * The first entry is not necessarily one that can answer: a fresh Gate
 * advertises the provider it has not got a key for first, and pinning its model
 * made the very first send a guaranteed 409. So the first model behind a
 * provider that can answer wins, and none does when no provider can.
 */
export function connectDefaultModel(
  profile: { model?: string },
  manifest: { backends?: readonly unknown[] },
  providers: readonly ModelProvidingEntry[],
): string | undefined {
  if (profile.model) return undefined;
  if ((manifest.backends?.length ?? 0) > 0) return undefined;
  for (const provider of providers) {
    if (!providerCanAnswer(provider)) continue;
    const first = provider.models?.[0];
    if (typeof first === 'string' && first.length > 0) return first;
  }
  return undefined;
}

/** The provider segment of a qualified "provider/model" id, if it has one. */
function providerOf(id: string): string | undefined {
  const separator = id.indexOf('/');
  return separator > 0 ? id.slice(0, separator) : undefined;
}

/** One collapsible provider group in the picker's section list. */
export type ModelSection<T extends ModelSearchable = ModelSearchable> = {
  key: string;
  title: string;
  data: T[];
};

/** Group key (and section key) for models reporting no provider identity. */
export const OTHER_GROUP_KEY = 'other';

/**
 * Group a flat catalog into per-provider sections for the model picker.
 *
 * A gateway catalog runs to hundreds of entries once several providers are
 * registered, so the picker renders collapsible provider sections instead of
 * one flat list. `providerId` is the stable group key and `provider` is its
 * display name; models reporting neither land in one explicit "Other" group,
 * because dropping unattributed entries would hide real, selectable models.
 */
/** Providers whose names are not their ids with a capital letter. */
const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  openai: 'OpenAI',
  xai: 'xAI',
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  nvidia: 'NVIDIA',
  zai: 'Z.ai',
  'z-ai': 'Z.ai',
  minimax: 'MiniMax',
  mistralai: 'Mistral',
  'meta-llama': 'Meta',
  moonshotai: 'Moonshot',
  huggingface: 'Hugging Face',
  opencode: 'OpenCode',
  'opencode-go': 'OpenCode Go',
  'opencode-zen': 'OpenCode Zen',
  'openai-codex': 'OpenAI Codex',
  'github-copilot': 'GitHub Copilot',
  lmstudio: 'LM Studio',
};

/**
 * A provider as a person would write it: "OpenAI", not "openai". Known
 * spellings first, then the id's words with their first letters raised; an id
 * that already carries capitals is left as its owner wrote it. How a provider
 * is wired up (`custom:`, `-oauth`) is not part of its name.
 */
export function providerDisplayName(provider: string): string {
  const trimmed = provider.trim().replace(/^custom:/i, '').replace(/-oauth$/i, '');
  if (!trimmed) return provider;
  // Catalog ids are untrusted, and a bare PROVIDER_NAMES[key] also reads
  // inherited Object.prototype members ("constructor", "toString",
  // "__proto__") as if they were known spellings. Only the table's own keys
  // may match; anything else falls through to the ordinary unknown-id path.
  const key = trimmed.toLowerCase().replaceAll('_', '-');
  const known = Object.hasOwn(PROVIDER_NAMES, key) ? PROVIDER_NAMES[key] : undefined;
  if (known) return known;
  if (trimmed !== trimmed.toLowerCase()) return trimmed;
  return trimmed
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function groupByProvider<T extends ModelSearchable>(
  models: T[],
  /** Search results come ranked, so their groups keep that order. */
  ranked = false,
): ModelSection<T>[] {
  const groups = new Map<string, ModelSection<T>>();
  for (const model of models) {
    const key = model.providerId ?? model.provider ?? OTHER_GROUP_KEY;
    const title = model.provider ?? model.providerId ?? 'Other';
    const existing = groups.get(key);
    if (existing) {
      existing.data.push(model);
    } else {
      groups.set(key, { key, title, data: [model] });
    }
  }
  const made = [...groups.values()];
  return ranked ? made : made.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Whether changing the model keeps the chat it is changed in.
 *
 * Measured 2026-12-26 (keep-chat-spike): on the streamed route the Gate uses,
 * Hermes switches model inside one chat — alpha, then beta, then a third from
 * another provider each answered with every earlier message in view. The old
 * belief ("a session's model is fixed at creation") holds only for whole
 * replies, which the Gate now locks to the pick (task 2). So:
 *
 * - a Gate keeps the chat: it routes the pick, with its provider, per message;
 * - a direct Hermes keeps it only when the provider is known — the picker
 *   supplies one, and `streamChat` sends it as `provider`. Without one Hermes
 *   answers on the default model while labelling the reply with the pick
 *   (measured), so the pick would be silently ignored and the chat must go.
 */
export function keepsChat(
  gateway: Pick<GatewayProfile, 'kind' | 'providerId'> | null | undefined,
): boolean {
  if (!gateway || gateway.kind === 'openclaw') return false;
  if (gateway.kind === 'custom') return true;
  return Boolean(gateway.providerId?.trim());
}

/**
 * Whether picking a model must release the current thread's session.
 *
 * False when the chat is kept (see `keepsChat`): the next message goes to the
 * same chat on the new model. Otherwise releasing is what makes the picker
 * mean something — the next send opens a fresh chat pinned to the choice.
 *
 * False whenever there is nothing to gain: no session open, or the same model
 * re-picked (compared on qualification-insensitive identity, so `openai/gpt-5`
 * and `gpt-5` are not a change worth resetting a conversation for).
 *
 * A first pick on a thread that never had an override DOES release when the
 * chat is not kept, reversing the earlier rule. That rule assumed an unpinned
 * thread is "already running the gateway's default", so a first pick would
 * match what was already serving and resetting would cost context for
 * nothing. The assumption does not hold: `effectiveModel` returns undefined
 * whenever no override is stored, and the app then has no idea what the host
 * actually opened the session with. Reported from device use on 2026-09-07 —
 * the operator picked a model, the session kept answering as something else,
 * and the turn came back empty. A pick that silently cannot take effect is
 * worse than losing the transcript of a no-op pick, so an unknown previous is
 * treated as "not proven to be `next`" — unless the backend takes the model
 * per message, where the pick reaches the wire either way.
 */
export function shouldReleaseSessionForModel(input: {
  previous?: string;
  next: string;
  hasSession: boolean;
  keepsChat?: boolean;
}): boolean {
  if (input.keepsChat) return false;
  if (!input.hasSession) return false;
  const next = input.next?.trim();
  if (!next) return false;
  const previous = input.previous?.trim();
  // Nothing to compare against: the app cannot prove the open session is
  // already serving `next`, so it must not assume that it is.
  if (!previous) return true;
  // A raw string compare reports a mismatch between two names for the same
  // model and throws away a thread that was already answering on the right one.
  return !sameModelId(previous, next);
}

/**
 * System line for a transcript emptied because the session had to be released.
 *
 * A thread that never had an override has no known previous model, and a
 * release (where the chat is not kept) happens anyway —
 * `shouldReleaseSessionForModel` treats "nothing proves the open session
 * serves `next`" as a change. There is no swap to
 * report in that case, and `Was X, now X` (the caller used to substitute
 * `next` for the missing previous) reads as a defect on the phone. Only a
 * real change — compared on qualification-insensitive identity, like every
 * other comparison here — names both models.
 */
export function modelSwitchAnnouncement(input: { previous?: string | null; next: string }): string {
  const previous = input.previous?.trim();
  const name = (id: string) => modelPickerName({ id });
  const opened = `New chat on ${name(input.next)}.`;
  return !previous || sameModelId(previous, input.next) ? opened : `${opened} The last one used ${name(previous)}.`;
}

/**
 * Apply a model pick the way the picker and `/model set` both must.
 *
 * Writes the Bot pin when a Bot is selected (ADR 0014) and says whether
 * the open session has to be released so the next turn actually runs on
 * `modelId`. On a gateway that keeps the chat (`keepsChat`), it never is:
 * the next message carries the new model into the same chat.
 */
export function applyModelOverride<T extends ModelBearing & Pick<GatewayProfile, 'kind' | 'providerId'>>(input: {
  gateway: T;
  modelId: string;
  /** Who offers the model, when the catalogue says. */
  providerId?: string;
  selectedBackendId: string | undefined;
  selectedBotId?: string;
  hasSession: boolean;
}): { gateway: T; releaseSession: boolean } {
  const gateway = withPickedModel(input.gateway, input, input.selectedBackendId, input.selectedBotId);
  return {
    gateway,
    releaseSession: shouldReleaseSessionForModel({
      previous: effectiveModel(input.gateway, input.selectedBackendId, input.selectedBotId),
      next: input.modelId,
      hasSession: input.hasSession,
      keepsChat: keepsChat(gateway),
    }),
  };
}
