import { redactSensitiveText } from '../credentials/redaction.mjs';

export function reasonFor(error) {
  const reason = String(error ?? '').trim()
    .replace(/^(?:(?:\[blocked_config:silent\]|RuntimeError:)\s*)+/i, '')
    .trim();
  const raw = redactSensitiveText(reason).slice(0, 300);
  const platform = /delivery platform '([a-z][a-z0-9 _-]*)' has no gateway credentials/i.exec(reason);
  let text = 'It failed.';
  if (platform) text = `${platform[1][0].toUpperCase()}${platform[1].slice(1)} isn’t signed in, so it couldn’t start.`;
  else if (/usage limit/i.test(reason)) text = 'Its plan ran out of usage.';
  else if (/subscription is required|free tier can only be used/i.test(reason)) text = 'Its plan doesn’t cover this model.';
  else if (/model is unavailable|\b410\b/i.test(reason) || /\b404\b/i.test(reason) && /model/i.test(reason)) text = 'Its model is no longer available.';
  else if (/TERMINAL_CWD/i.test(reason) && /lock/i.test(reason)) text = 'Another routine was using the same folder.';
  else if (/idle for|TimeoutError/i.test(reason)) text = 'It stopped responding.';
  else if (/empty response/i.test(reason)) text = 'It ended without an answer.';
  else if (/truncated/i.test(reason)) text = 'Its answer was too long and got cut.';
  else if (/interrupted|Scheduler restarted/i.test(reason)) text = 'Cut off before it finished';
  return { text, ...(raw ? { raw } : {}) };
}
