const PLAN_IDS = new Set(['chatgpt', 'claude', 'opencode-go']);

/** Names a model actually listed. Empty when none are known, so the field stays off the row. */
export function effortFields(names, defaultName) {
  const efforts = [];
  const seen = new Set();
  for (const name of Array.isArray(names) ? names : []) {
    const text = typeof name === 'string' ? name.trim() : '';
    if (!text || seen.has(text)) continue;
    seen.add(text);
    efforts.push(text);
  }
  if (efforts.length === 0) return {};
  const fallback = typeof defaultName === 'string' ? defaultName.trim() : '';
  return {
    efforts,
    ...(fallback && efforts.includes(fallback) ? { defaultEffort: fallback } : {}),
  };
}

export function codexEffortFields(model) {
  const names = Array.isArray(model?.supportedReasoningEfforts)
    ? model.supportedReasoningEfforts.map((entry) => entry?.reasoningEffort)
    : [];
  return effortFields(names, model?.defaultReasoningEffort);
}

export function variantEffortFields(model) {
  const variants = model?.variants;
  const names = Array.isArray(variants)
    ? variants
    : variants && typeof variants === 'object' ? Object.keys(variants) : [];
  const named = typeof model?.defaultVariant === 'string' ? model.defaultVariant : undefined;
  return effortFields(names, named);
}

/** A Hermes catalog row. A string stays a string. An object counts only when it names a model. */
export function hermesCatalogModel(entry) {
  if (typeof entry === 'string') {
    const modelId = entry.trim();
    return modelId ? { modelId, fields: {} } : null;
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const rawId = typeof entry.id === 'string' ? entry.id
    : typeof entry.model === 'string' ? entry.model
      : typeof entry.name === 'string' ? entry.name : '';
  const modelId = rawId.trim();
  if (!modelId) return null;
  const raw = entry.reasoning_efforts ?? entry.reasoningEfforts ?? entry.efforts;
  const names = Array.isArray(raw)
    ? raw.map((item) => (typeof item === 'string' ? item : item?.reasoningEffort ?? item?.effort ?? item?.name))
    : [];
  const fallback = entry.default_reasoning_effort ?? entry.defaultReasoningEffort ?? entry.defaultEffort;
  return { modelId, fields: effortFields(names, fallback) };
}

/** Effort levels from Claude's initialize payload, matched onto one alias. */
export function claudeAliasEfforts(catalog, alias) {
  if (!Array.isArray(catalog)) return {};
  const needle = String(alias).toLowerCase();
  const match = catalog.find((model) => {
    const id = typeof model?.id === 'string' ? model.id.toLowerCase() : '';
    const name = typeof model?.name === 'string' ? model.name.toLowerCase() : '';
    const display = typeof model?.displayName === 'string' ? model.displayName.toLowerCase() : '';
    return id.includes(needle) || name.includes(needle) || display.includes(needle);
  });
  if (!match) return {};
  const levels = match.supportedEffortLevels ?? match.supported_effort_levels;
  const fallback = match.defaultEffortLevel ?? match.defaultEffort ?? match.default_effort_level;
  return effortFields(levels, fallback);
}

function refuse(message) {
  const error = new Error(message);
  error.status = 400;
  error.code = 'invalid_effort';
  throw error;
}

/**
 * The effort a turn may carry, or undefined when the request named none.
 * A name that model does not list is a 400 in one plain sentence.
 */
export function assertKnownEffort(models, model, effort) {
  if (effort == null || effort === '') return undefined;
  if (typeof effort !== 'string' || !effort.trim() || effort.trim() !== effort) {
    refuse('Pick an effort this model has.');
  }
  const rows = Array.isArray(models) ? models : [];
  const match = rows.find((row) => {
    if (!row || typeof row !== 'object') return false;
    if (model?.providerId && row.providerId && row.providerId !== model.providerId) return false;
    return row.modelId === model?.modelId || row.id === model?.modelId;
  });
  const allowed = match?.efforts;
  if (!Array.isArray(allowed) || !allowed.includes(effort)) {
    refuse(Array.isArray(allowed) && allowed.length
      ? `This model has no effort called ‘${effort}’.`
      : 'This model does not take an effort.');
  }
  return effort;
}

/**
 * The effort a turn goes out with. A request that named none never asks the
 * backend for its models. A list that could not be read is not a refusal: the
 * message matters more than how long the model thinks about it.
 */
export async function effortForTurn(backend, model, raw) {
  if (raw == null || raw === '') return undefined;
  let models = [];
  try {
    if (typeof backend?.listModels === 'function') models = await backend.listModels();
  } catch {
    return undefined;
  }
  if (backend?.effortsKnown?.() === false) return undefined;
  return assertKnownEffort(models, model, raw);
}

const EFFORT_KEEP_MS = 30 * 60 * 1000;
const EFFORT_READ_MS = 8_000;

/** Reading the levels starts a process, so a good answer is kept and a slow one is given up. */
export function createEffortReader(read, { now = () => Date.now(), keepMs = EFFORT_KEEP_MS, timeoutMs = EFFORT_READ_MS } = {}) {
  let kept = null;
  let reading = null;
  return async () => {
    if (kept && now() - kept.at < keepMs) return kept.value;
    reading ??= (async () => {
      const controller = new AbortController();
      let timer;
      const late = new Promise((resolve) => {
        timer = setTimeout(() => { controller.abort(); resolve([]); }, timeoutMs);
      });
      try {
        const value = await Promise.race([Promise.resolve(read({ signal: controller.signal })).catch(() => []), late]);
        if (Array.isArray(value) && value.length > 0) kept = { at: now(), value };
        return kept?.value ?? [];
      } finally {
        clearTimeout(timer);
        reading = null;
      }
    })();
    return reading;
  };
}

export function knownPlanId(value) {
  return typeof value === 'string' && PLAN_IDS.has(value) ? value : '';
}
