import { botSpendRows, botSpendTotal } from '@/lib/gateway/spend-report';
import type { SessionUsageInput } from '@/lib/gateway/session-analytics';
import { chatDay } from '@/lib/usage/chat-day';

declare const __dirname: string;
const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as { readFileSync(path: string, encoding: string): string };
const readSource = (...parts: string[]) =>
  nodeFs.readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8').replace(/\r\n/g, '\n');

const NOW = new Date(2026, 11, 24, 12).getTime();
const chat = (daysAgo: number, tokens: number, cost: number | null = null): SessionUsageInput => ({
  id: `c${daysAgo}-${tokens}`,
  input_tokens: tokens,
  output_tokens: 0,
  estimated_cost_usd: cost,
  last_active: Math.floor((NOW - daysAgo * 86_400_000) / 1000),
});
const read = (sessions: SessionUsageInput[], rowCount = sessions.length) => ({ ok: true as const, sessions, rowCount });

describe('what the Bots used', () => {
  test('a Bot’s week leaves out a chat from three weeks ago, and its whole read keeps it', () => {
    const [row] = botSpendRows([{ botId: 'forge', read: read([chat(0, 40), chat(4, 20), chat(21, 9)]) }], NOW);
    expect(row.weekTokens).toBe(60);
    expect(row.tokens).toBe(69);
  });

  test('the money is every Bot’s, an estimate stays an estimate, and a Bot that could not be read is counted out', () => {
    const rows = botSpendRows([
      { botId: 'a', read: read([chat(0, 10, 1.5)]) },
      { botId: 'b', read: read([chat(0, 5, 0.5)], 200) },
      { botId: 'c', read: { ok: false } },
    ], NOW);
    expect(botSpendTotal(rows)).toEqual({ tokens: 15, costUsd: 2, basis: 'estimated', rowCount: 200, unread: 1 });
  });

  test('Bots with no costs at all report none, never zero', () => {
    const total = botSpendTotal(botSpendRows([{ botId: 'a', read: read([chat(0, 10)]) }], NOW));
    expect([total.costUsd, total.basis]).toEqual([null, 'none']);
  });

  test('an old chat is named by its date, a recent one by its day', () => {
    expect(chatDay(NOW, NOW, 'en-US')).toBe('Today');
    expect(chatDay(NOW - 4 * 86_400_000, NOW, 'en-US')).toBe('Sunday');
    expect(chatDay(NOW - 21 * 86_400_000, NOW, 'en-US')).toBe('Dec 3');
    expect(chatDay(NOW - 7 * 86_400_000, NOW, 'en-US')).toBe('Dec 17');
    expect(chatDay(null, NOW, 'en-US')).toBe('');
  });

  test('a cap is set on its own Bot’s page, with the warning when the caps cannot be read', () => {
    const usage = readSource('src', 'app', 'usage', 'index.tsx');
    const bot = readSource('src', 'app', 'usage', 'bot', '[botId].tsx');
    expect(usage).not.toContain('onSetBudget');
    expect(bot).toContain('onSetBudget');
    expect(bot).toContain("budgetsStatus === 'unread'");
  });
});
