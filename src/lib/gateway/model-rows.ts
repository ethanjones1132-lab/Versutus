/** The Gate's model catalogue, shaped for a picker. */
import { visibleModelRows } from './model-selection';
import { modelLockFor, type ModelTurnLock } from './run-failures';

/**
 * The lock a catalogue row is drawn with: this device's recorded turn failure
 * when there is one, and otherwise the Gate's own verdict on the row.
 *
 * `thread-config-sheet` renders exactly one reason for a locked row, and
 * `hiddenReason` is exactly that — why this row cannot be picked — so it rides
 * the slot that already exists rather than the sheet growing a second one.
 * `recordedAt: 0` because the Gate's verdict is standing, not a turn this device
 * watched fail, and a clock call inside the memo would make every re-render
 * build new rows.
 */
function catalogueLock(
  model: Record<string, unknown>,
  deviceLock: ModelTurnLock | undefined,
): ModelTurnLock | undefined {
  if (deviceLock) return deviceLock;
  const reason = typeof model.hiddenReason === 'string' ? model.hiddenReason : '';
  if (!reason) return undefined;
  return {
    model: String(model.id || model.model || model.name || ''),
    reason,
    recordedAt: 0,
    source: 'gate',
  };
}

/**
 * A row the Gate flagged is dropped, except the one this thread is pinned to,
 * which has to stay visible and say why it cannot be picked.
 */
export function catalogueRows(
  catalog: Parameters<typeof visibleModelRows>[0],
  threadModel: string | undefined,
  locks: Record<string, ModelTurnLock> | undefined,
) {
  return visibleModelRows(catalog, threadModel).map((model: Record<string, unknown>) => ({
    id: String(model.id || model.model || model.name || ''),
    provider: model.provider as string | undefined,
    providerId: (model.providerId ?? model.provider) as string | undefined,
    modelId: (model.modelId as string | undefined) ?? undefined,
    catalogState: (model.catalogSource ?? model.catalogState) as string | undefined,
    available: model.available !== false,
    context: (model.context ?? model.contextLength) as number | undefined,
    price: (model.cost ?? model.price) as number | undefined,
    auth: (model.authStatus ?? model.auth) as string | undefined,
    usage: model.usage as string | undefined,
    backendId: model.backendId as string | undefined,
    // Only a Gate that says which efforts a model takes puts these on a row.
    ...(Array.isArray(model.efforts) && model.efforts.length > 0
      ? { efforts: model.efforts.filter((item): item is string => typeof item === 'string') }
      : {}),
    ...(typeof model.defaultEffort === 'string' ? { defaultEffort: model.defaultEffort } : {}),
    ...(typeof model.description === 'string' && model.description ? { description: model.description } : {}),
    // This device's recorded turn failure for the row, when one exists —
    // the picker renders the row locked with its reason.
    modelLock: catalogueLock(model, modelLockFor(locks, String(
      model.id || model.model || model.name || '',
    ))),
  }));
}
