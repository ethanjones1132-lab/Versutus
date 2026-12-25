import { sameModelId, withSelectedModel } from '@/lib/gateway/model-selection';
import type { GatewayProfile } from '@/lib/gateway/types';

/** The parts of a model row that say which efforts it takes. */
export type EffortRow = {
  id?: string;
  modelId?: string;
  backendId?: string;
  efforts?: readonly string[];
  defaultEffort?: string;
};

type EffortBearing = Pick<GatewayProfile, 'effort' | 'backendEfforts' | 'botEfforts'>;

/** Kept where the model is kept: per Bot, else per backend, else the profile. */
export function keptEffort(
  profile: EffortBearing | null | undefined,
  backendId: string | undefined,
  botId?: string,
): string | undefined {
  if (!profile) return undefined;
  if (botId) return profile.botEfforts?.[botId];
  if (backendId) return profile.backendEfforts?.[backendId];
  return profile.effort;
}

/** Records an effort, or forgets it when there is none. */
export function withEffort<T extends EffortBearing>(
  profile: T,
  effort: string | undefined,
  backendId: string | undefined,
  botId?: string,
): T {
  const set = (map: Record<string, string> | undefined, key: string) => {
    const next = { ...(map ?? {}) };
    if (effort) next[key] = effort;
    else delete next[key];
    return next;
  };
  if (botId) return { ...profile, botEfforts: set(profile.botEfforts, botId) };
  if (backendId) return { ...profile, backendEfforts: set(profile.backendEfforts, backendId) };
  return { ...profile, effort };
}

/**
 * The effort to keep after the model changes: the same one if the new model has
 * it, else that model's default, else none. Nothing kept stays nothing.
 */
export function effortAfterModelChange(kept: string | undefined, row: EffortRow | undefined): string | undefined {
  const efforts = row?.efforts ?? [];
  if (!kept || efforts.length === 0) return undefined;
  if (efforts.includes(kept)) return kept;
  return row?.defaultEffort && efforts.includes(row.defaultEffort) ? row.defaultEffort : undefined;
}

export function modelRowFor<T extends EffortRow>(
  rows: readonly T[],
  model: string | undefined,
  backendId: string | undefined,
): T | undefined {
  if (!model) return undefined;
  const here = rows.filter((row) => !row.backendId || !backendId || row.backendId === backendId);
  return here.find((row) => row.id === model) ?? here.find((row) => sameModelId(row.id, model));
}

/** A turn carries an effort only when the row for its model lists it. */
export function effortForSend(
  rows: readonly EffortRow[],
  model: string | undefined,
  backendId: string | undefined,
  kept: string | undefined,
): string | undefined {
  if (!kept) return undefined;
  return modelRowFor(rows, model, backendId)?.efforts?.includes(kept) ? kept : undefined;
}

/**
 * A plan's model and effort, kept the way a picked model is: for the Bot, or for
 * the direct chat along with the model's owner.
 */
export function withCarriedModel(
  profile: GatewayProfile,
  choice: { modelId: string; providerId?: string; effort?: string },
  backendId: string | undefined,
  botId?: string,
): GatewayProfile {
  const selected = botId
    ? withSelectedModel(profile, choice.modelId, backendId, botId)
    : {
        ...withSelectedModel(profile, choice.modelId, backendId),
        providerId: choice.providerId ?? profile.providerId,
      };
  return withEffort(selected, choice.effort, backendId, botId);
}
