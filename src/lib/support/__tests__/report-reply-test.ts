import { REPORT_QUOTE_MAX, reportReplyLink, supportEmail } from '@/lib/support/report-reply';

test('a report is an email to the support address with the reply quoted, cut if long', () => {
  const link = reportReplyLink({ text: 'x'.repeat(REPORT_QUOTE_MAX + 50), timestamp: 1_800_000_000_000 }, 'help@example.com');
  expect(link).toMatch(/^mailto:help%40example\.com\?subject=Versutus%3A%20report%20a%20reply&body=/);
  const body = decodeURIComponent(link!.split('&body=')[1]);
  expect(body).toContain('What is wrong with this reply?');
  expect(body).toContain(`${'x'.repeat(REPORT_QUOTE_MAX)}…`);
  expect(body).toContain('Shown at: 2027-01-15T08:00:00.000Z');
});

test('with no support address set there is no report button at all', () => {
  expect(reportReplyLink({ text: 'hi' }, null)).toBeNull();
  expect(supportEmail({})).toBeNull();
  expect(supportEmail({ supportEmail: 'not an address' })).toBeNull();
  expect(supportEmail({ supportEmail: ' help@example.com ' })).toBe('help@example.com');
});
