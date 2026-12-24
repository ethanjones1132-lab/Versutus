/** What this phone asked to be told about. Booleans only. */
export type UsageAlerts = {
  nearlyOut: boolean;
  runsOutEarly: boolean;
  refilled: boolean;
  newWeek: boolean;
};

export const USAGE_ALERT_DEFAULTS: UsageAlerts = {
  nearlyOut: true,
  runsOutEarly: true,
  refilled: true,
  newWeek: false,
};

const KEYS = ['nearlyOut', 'runsOutEarly', 'refilled', 'newWeek'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Keeps the four switches. Anything else in the answer is dropped. */
export function parseUsageAlerts(raw: unknown): UsageAlerts {
  const next: UsageAlerts = { ...USAGE_ALERT_DEFAULTS };
  if (!isRecord(raw)) return next;
  for (const key of KEYS) {
    if (typeof raw[key] === 'boolean') next[key] = raw[key];
  }
  return next;
}
