/**
 * What an `approval.required` payload says it is for, so the person approves
 * the request and not their own prompt. Every backend words it differently:
 *   - Gate run supervisor: `{operation, risk, summary}` (the operation is a
 *     verb like `exec`, never a command)
 *   - OpenCode: `{command, permission, resources, metadata.description}`
 *   - Claude Code, Codex, ACP: `{summary, state}`
 *   - Hermes: `{command, description}`, on the event and on the run status
 * Only a field the payload names is carried. Nothing is guessed from a prompt.
 */
export type ApprovalDetail = { command?: string; file?: string; summary?: string };

const FILE_PERMISSIONS = /^(edit|write|read|external_directory)$/;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const words = (value: unknown, joinWith = ' '): string | undefined => {
  const joined = Array.isArray(value)
    ? value.filter((part) => typeof part === 'string').join(joinWith)
    : value;
  return typeof joined === 'string' && joined.trim() ? joined.trim() : undefined;
};

/** Takes a run event (`data` or `payload`) or a bare payload. */
export function approvalDetail(raw: unknown): ApprovalDetail | undefined {
  const frame = record(raw);
  if (!frame) return undefined;
  const body = record(frame.data) ?? record(frame.payload) ?? frame;
  // A card announced again with its ruling is not a request any more.
  if (typeof body.state === 'string' && body.state !== 'pending') return undefined;
  const metadata = record(body.metadata);
  const command = words(body.command) ?? words(metadata?.command);
  const file =
    words(body.path) ??
    words(body.file) ??
    (FILE_PERMISSIONS.test(String(body.permission ?? body.action ?? ''))
      ? words(body.resources, ', ')
      : undefined);
  const summary =
    words(body.summary) ?? words(body.description) ?? words(metadata?.description) ?? words(body.reason);
  if (!command && !file && !summary) return undefined;
  return {
    ...(command ? { command } : {}),
    ...(file ? { file } : {}),
    ...(summary ? { summary } : {}),
  };
}
