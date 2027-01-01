// ─── Report this reply ────────────────────────────────────────────
// Google Play asks apps that show AI-written content to let people flag it
// without leaving the app. A reply in Versutus comes from the user's own agent,
// so there is nothing to moderate on a server; the report is an email, written
// in the user's own mail app, that they send or discard. Nothing leaves the
// phone unless they press Send there.

import Constants from 'expo-constants';

/** The address reports go to, from app config `extra.supportEmail`. */
export function supportEmail(extra: Record<string, unknown> | undefined = Constants.expoConfig?.extra): string | null {
  const value = extra?.supportEmail;
  return typeof value === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) ? value.trim() : null;
}

/** How much of the reply goes in the email, so a long one still opens. */
export const REPORT_QUOTE_MAX = 1500;

/** The mailto link for one reply, or null when no address is set. */
export function reportReplyLink(reply: { text: string; timestamp?: number }, to: string | null = supportEmail()): string | null {
  if (!to) return null;
  const text = reply.text.length > REPORT_QUOTE_MAX ? `${reply.text.slice(0, REPORT_QUOTE_MAX)}…` : reply.text;
  const when = reply.timestamp ? new Date(reply.timestamp < 1e12 ? reply.timestamp * 1000 : reply.timestamp).toISOString() : 'unknown';
  const body = [
    'What is wrong with this reply?',
    '',
    '',
    '--- The reply (from my own agent) ---',
    text,
    '',
    `Shown at: ${when}`,
  ].join('\n');
  return `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent('Versutus: report a reply')}&body=${encodeURIComponent(body)}`;
}
