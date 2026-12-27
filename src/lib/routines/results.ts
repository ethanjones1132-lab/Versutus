import { AutomationParseError } from '@/lib/routines/automation-types';
import { clockFace, plainLine, spokenClock } from '@/lib/routines/day-words';

export const RESULTS_UNREADABLE = 'The results on this PC could not be read.';

export type ResultEnd = 'finished' | 'failed' | 'stopped' | 'cut-off';

export type ResultWhy = {
  text: string;
  raw?: string;
};

export type ResultOpen = {
  page: 'own' | 'run';
  id: string;
};

export type ResultRow = {
  id: string;
  routine: string;
  name: string;
  backendId?: string;
  botId?: string;
  scopeBotId?: string | null;
  startedAt: number;
  endedAt?: number;
  end: ResultEnd;
  why?: ResultWhy;
  headline?: string;
  from?: 'asked' | 'read';
  says?: 'could-not' | 'nothing';
  open?: ResultOpen;
};

export type ResultPage = {
  results: ResultRow[];
  more: boolean;
  unreadable: number;
};

export type HeadlineAskFailure = {
  routine: string;
  message?: string;
};

export type HeadlineAsk = {
  changed: string[];
  failed: HeadlineAskFailure[];
};

export type DayRow = ResultRow & { times: number; gem: boolean };

export type ResultDay = {
  key: string;
  title: string;
  line: string;
  rows: DayRow[];
};

export type ResultTone = 'plain' | 'amber' | 'quiet';

export type ResultWords = {
  title: string;
  tone: ResultTone;
  note?: string;
  line: string;
};

export type HeadlineSplit = {
  title?: string;
  couldNot?: boolean;
  body: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function isResultEnd(value: unknown): value is ResultEnd {
  return value === 'finished' || value === 'failed' || value === 'stopped' || value === 'cut-off';
}

function parseResultRow(value: unknown): ResultRow | null {
  if (!isRecord(value)) return null;
  const id = nonEmpty(value.id);
  const routine = nonEmpty(value.routine);
  const name = nonEmpty(value.name);
  const backendId = nonEmpty(value.backendId);
  const startedAt = typeof value.startedAt === 'number' && Number.isFinite(value.startedAt)
    ? value.startedAt
    : null;
  if (!id || !routine || !name || startedAt === null || !isResultEnd(value.end)) return null;
  const row: ResultRow = { id, routine, name, startedAt, end: value.end };
  if (backendId) row.backendId = backendId;
  const botId = nonEmpty(value.botId);
  const scopeBotId = nonEmpty(value.scopeBotId);
  const endedAt = typeof value.endedAt === 'number' && Number.isFinite(value.endedAt) ? value.endedAt : undefined;
  const headline = nonEmpty(value.headline);
  if (botId) row.botId = botId;
  if (scopeBotId) row.scopeBotId = scopeBotId;
  else if (value.scopeBotId === null) row.scopeBotId = null;
  if (endedAt !== undefined) row.endedAt = endedAt;
  if (isRecord(value.why)) {
    const text = nonEmpty(value.why.text);
    const raw = nonEmpty(value.why.raw);
    if (text) row.why = { text, ...(raw ? { raw } : {}) };
  }
  if (headline) row.headline = headline;
  if (value.from === 'asked' || value.from === 'read') row.from = value.from;
  if (value.says === 'could-not' || value.says === 'nothing') row.says = value.says;
  if (isRecord(value.open)) {
    const page = value.open.page === 'own' || value.open.page === 'run' ? value.open.page : null;
    const target = nonEmpty(value.open.id);
    if (page && target) row.open = { page, id: target };
  }
  return row;
}

export function parseResults(value: unknown): ResultPage {
  if (!isRecord(value) || !Array.isArray(value.results)) {
    throw new AutomationParseError(RESULTS_UNREADABLE);
  }
  const results: ResultRow[] = [];
  for (const raw of value.results) {
    const row = parseResultRow(raw);
    if (row) results.push(row);
  }
  const more = value.more === true;
  const unreadable = typeof value.unreadable === 'number'
    && Number.isInteger(value.unreadable)
    && value.unreadable >= 0
    ? value.unreadable
    : 0;
  return { results, more, unreadable };
}

export function parseHeadlineAsk(value: unknown): HeadlineAsk {
  if (!isRecord(value) || !Array.isArray(value.changed) || !Array.isArray(value.failed)) {
    throw new AutomationParseError('The headline setting could not be changed.');
  }
  const changed: string[] = [];
  for (const raw of value.changed) {
    const key = nonEmpty(raw);
    if (key) changed.push(key);
  }
  const failed: HeadlineAskFailure[] = [];
  for (const raw of value.failed) {
    if (!isRecord(raw)) continue;
    const routine = nonEmpty(raw.routine);
    if (!routine) continue;
    const message = nonEmpty(raw.message);
    failed.push({ routine, ...(message ? { message } : {}) });
  }
  return { changed, failed };
}

const DAY_MS = 86_400_000;

function sameLocalDay(at: number, now: number): boolean {
  const left = new Date(at);
  const right = new Date(now);
  return left.getFullYear() === right.getFullYear()
    && left.getMonth() === right.getMonth()
    && left.getDate() === right.getDate();
}

function localDayNumber(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayTitle(date: Date, now: number): string {
  const today = localDayNumber(new Date(now));
  const below = localDayNumber(date);
  if (below === today) return 'Today';
  if (below === today - 1) return 'Yesterday';
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function wentWrong(row: ResultRow): boolean {
  return row.end !== 'finished' || row.says === 'could-not' || Boolean(row.why?.text);
}

function dayLine(total: number, badRoutines: number): string {
  const results = `${total} ${total === 1 ? 'result' : 'results'}.`;
  if (total === 1 && badRoutines === 0) return results;
  if (badRoutines > 0) {
    return `${results} ${badRoutines} ${badRoutines === 1 ? 'routine' : 'routines'} didn’t work.`;
  }
  return `${results} All worked.`;
}

function failureKey(row: ResultRow): string | null {
  if (row.end !== 'failed' && row.end !== 'cut-off') return null;
  return `${row.routine}\u0000${row.why?.text ?? ''}`;
}

/**
 * Every result, by the phone's own day, newest first. A day's line counts the
 * runs themselves (a repeated failure is still that many runs) and the
 * routines that did not work. The same failure of one routine in one day is
 * one row; a different reason or another routine is its own.
 */
export function resultDays(rows: readonly ResultRow[], now: number): ResultDay[] {
  const sorted = rows
    .filter((row) => Number.isFinite(row.startedAt))
    .slice()
    .sort((a, b) => b.startedAt - a.startedAt);
  const groups = new Map<string, { date: Date; day: number; rows: ResultRow[] }>();
  for (const row of sorted) {
    const date = new Date(row.startedAt);
    if (!Number.isFinite(date.getTime())) continue;
    const key = dayKey(date);
    let group = groups.get(key);
    if (!group) {
      group = {
        date: new Date(date.getFullYear(), date.getMonth(), date.getDate()),
        day: localDayNumber(date),
        rows: [],
      };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  const ordered = [...groups.entries()].sort((a, b) => b[1].day - a[1].day);
  const days: ResultDay[] = [];
  for (const [key, group] of ordered) {
    const collapsed: DayRow[] = [];
    const failures = new Map<string, DayRow>();
    for (const row of group.rows) {
      const groupKey = failureKey(row);
      if (groupKey) {
        const held = failures.get(groupKey);
        if (held) {
          held.times += 1;
          continue;
        }
      }
      const dayRow: DayRow = { ...row, times: 1, gem: false };
      if (groupKey) failures.set(groupKey, dayRow);
      collapsed.push(dayRow);
    }
    const finishedByBot = new Set<string>();
    for (const row of collapsed) {
      if (row.end !== 'finished' || row.says === 'could-not' || !row.botId) continue;
      const bot = JSON.stringify([row.backendId, row.scopeBotId, row.botId]);
      if (finishedByBot.has(bot)) continue;
      finishedByBot.add(bot);
      row.gem = true;
    }
    const total = collapsed.reduce((sum, row) => sum + row.times, 0);
    const bad = new Set(collapsed.filter(wentWrong).map((row) => row.routine));
    days.push({
      key,
      title: dayTitle(group.date, now),
      line: dayLine(total, bad.size),
      rows: collapsed,
    });
  }
  return days;
}

/** "48 s", "6 min", "2 h 5 min". */
function spanWords(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

function rowTime(row: ResultRow & { times?: number }, now: number, hour12: boolean): string {
  const times = row.times ?? 1;
  if (times > 1) return `${times} times${sameLocalDay(row.startedAt, now) ? ' today' : ''}`;
  if (!Number.isFinite(row.startedAt)) return '';
  return spokenClock(clockFace(new Date(row.startedAt), hour12));
}

/** The words on one result row: title, tone, note (when the run said it couldn't) and its time line. */
export function resultWords(
  row: ResultRow & { times?: number },
  now: number,
  hour12: boolean,
): ResultWords {
  const line = rowTime(row, now, hour12);
  if (row.end === 'failed' || row.end === 'cut-off' || row.why?.text) {
    return {
      title: row.why?.text ?? (row.end === 'cut-off' ? 'Cut off before it finished' : row.end === 'stopped' ? 'Stopped' : 'It failed.'),
      tone: 'amber',
      line,
    };
  }
  if (row.says === 'could-not') {
    return {
      title: row.headline ?? 'Finished',
      tone: 'plain',
      note: 'It says it couldn’t do this.',
      line,
    };
  }
  if (row.end === 'stopped') {
    return { title: 'Stopped', tone: 'amber', line };
  }
  if (row.says === 'nothing' || row.headline === 'Nothing to report') {
    return { title: 'Nothing to report', tone: 'quiet', line };
  }
  if (!row.headline) {
    const took = row.endedAt !== undefined && row.endedAt >= row.startedAt
      ? spanWords(row.endedAt - row.startedAt)
      : '';
    return {
      title: took ? `Finished, took ${took}` : 'Finished',
      tone: 'plain',
      line,
    };
  }
  return { title: row.headline, tone: 'plain', line };
}

// The headline rules from the Gate's `headline.mjs`, kept in step with the
// shared fixture. The splitter also knows where the headline came from so the
// report keeps everything except that source line or portion.
const HEADLINE_MAX = 160;
const ASKED = /^(headline|could not do it)\s*:\s*(\S.*)$/i;
const SILENT = /^\W*(?:silent|no[_ ]reply)\W*$/i;
const NOTICES = new Set([
  'Your request was not processed. Send it again if you still want me to carry it out.',
  'This turn did not complete. Some actions may already have run; verify their effects before resending.',
  'An automated delivery was interrupted and was not run again. Some actions may already have run; verify their effects.',
]);
const VERDICT = /^(?:the\s+)?(?:bottom line|verdict|summary|outcome|result|tl;?dr|in short|operating verdict)\b/i;
const FAILED = /^(?:sorry[,.]?\s+)?(?:(?:i|we)\s+(?:could\s?n[o’']?t|could not|can(?:no|['’])t|was\s?n[o’']?t able|was not able|were unable|was unable|am unable|did\s?n[o’']?t (?:finish|complete)|did not (?:finish|complete)|failed to|reached the maximum)|unable to\b|could not\b|couldn[’']t\b|failed to\b|blocked:|(?:this )?(?:run|job|task)\s+(?:was\s+)?(?:failed|blocked|aborted|did not (?:finish|complete)))/i;
const LABEL = /^(?:[-*]\s+)?\*\*[^*]{1,40}(?::\*\*|\*\*\s*:)|^[A-Z][\w /-]{1,24}:\s*(?:`|\d|[A-Za-z-]+$)/;
const THINKING = /^(?:ok(?:ay)?[,.]?\s+)?(?:now\b|let me\b|let['’]s\b|i(?:['’]ll| will| need to| also need| should|['’]m going)\b|next[,:]|first[,:]|fixing\b|corrected:)/i;
const JUNK = /^(?:<|[\w.-]+[\\/][\w.\\/-]+$|\?\?|operation interrupted|response truncated)/i;
const LOST = /^(?:operation interrupted\.?|response truncated due to output length limit)$/i;
const ITERATION_LIMIT = /^I reached the maximum iterations \(\d+\) but couldn['’]t summarize\. Error: [^\r\n]+$/;

function sentence(text: string, max = HEADLINE_MAX): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  const match = /^(.{12,}?[.!?])(?=\s+[A-Z“"'(*`]|$)/.exec(collapsed);
  let said = match && match[1].length <= max ? match[1] : collapsed;
  if (said.length > max) {
    const end = said.lastIndexOf(' ', max - 1);
    said = `${said.slice(0, end > 0 ? end : max - 1)}…`;
  }
  return said;
}

type UsableLine = { idx: number; raw: string; head: boolean; words: string };

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A labelled line can have more detail after the sentence used as its title. */
function removeLabelledTitle(drop: Set<number>, edits: Map<number, string>, idx: number, words: string, title: string) {
  const normalized = words.replace(/\s+/g, ' ').trim();
  const prefix = title.endsWith('…') ? title.slice(0, -1) : title;
  const rest = normalized.startsWith(prefix) ? normalized.slice(prefix.length).trim() : '';
  if (rest) edits.set(idx, rest);
  else drop.add(idx);
}

function removeTitle(
  drop: Set<number>,
  edits: Map<number, string>,
  entry: UsableLine,
  title: string,
): void {
  if (!title) return;
  if (title.endsWith('…')) {
    removeLabelledTitle(drop, edits, entry.idx, entry.words, title);
    return;
  }
  const collapsed = entry.words.replace(/\s+/g, ' ').trim();
  const wanted = title.replace(/\s+/g, ' ').trim();
  if (wanted === collapsed) {
    drop.add(entry.idx);
    return;
  }
  let pos = entry.raw.indexOf(title);
  let found = title.length;
  if (pos < 0) {
    const loose = new RegExp(title.split(/\s+/).map(escapeRegExp).join('\\s+'));
    const match = loose.exec(entry.raw);
    if (match) {
      pos = match.index;
      found = match[0].length;
    }
  }
  if (pos < 0) {
    drop.add(entry.idx);
    return;
  }
  let before = entry.raw.slice(0, pos);
  let after = entry.raw.slice(pos + found).replace(/^\s+/, '');
  for (const mark of ['**', '__', '~~', '*', '_']) {
    if (before.endsWith(mark) && after.startsWith(mark)) {
      before = before.slice(0, -mark.length);
      after = after.slice(mark.length).replace(/^\s+/, '');
      break;
    }
  }
  const left = `${before}${after}`.replace(/\s+$/, '');
  if (left.trim()) edits.set(entry.idx, left);
  else drop.add(entry.idx);
}

function bodyAfter(
  lines: readonly string[],
  drop: ReadonlySet<number>,
  edits: ReadonlyMap<number, string>,
): string {
  const out: string[] = [];
  lines.forEach((line, index) => {
    if (drop.has(index)) return;
    if (edits.has(index)) {
      const changed = edits.get(index) ?? '';
      if (changed.trim()) out.push(changed);
      return;
    }
    out.push(line);
  });
  return out.join('\n').trim();
}

/**
 * The answer's headline and what is left of the report once that source line
 * or portion is removed. Asked headlines, verdicts, lists and prose follow the
 * Gate's rules; a report with no usable headline keeps its whole body.
 */
export function splitHeadline(answer: string): HeadlineSplit {
  const text = String(answer ?? '').replace(/\r\n/g, '\n').trim();
  if (!text || text === '(empty)') return { body: '' };
  if (NOTICES.has(text) || LOST.test(text) || ITERATION_LIMIT.test(text)) return { body: '' };
  const allLines = text.split('\n');
  const drop = new Set<number>();
  const edits = new Map<number, string>();
  let declared = false;
  let offset = 0;
  let lines = allLines;
  if (allLines[0]?.trim() === '[CRON_FAILURE]') {
    declared = true;
    offset = 1;
    drop.add(0);
    lines = allLines.slice(1);
  }
  const real = lines
    .map((raw, index) => ({ raw, idx: index + offset }))
    .filter((line) => line.raw.trim());
  if (!declared && real.length === 1 && SILENT.test(real[0]!.raw)) return { body: '' };

  for (const line of real.slice(0, 3)) {
    const match = ASKED.exec(plainLine(line.raw));
    if (!match) continue;
    const title = sentence(match[2]!);
    removeLabelledTitle(drop, edits, line.idx, match[2]!, title);
    return {
      title,
      ...(declared || /^could/i.test(match[1]!) ? { couldNot: true } : {}),
      body: bodyAfter(allLines, drop, edits),
    };
  }

  const usable: UsableLine[] = [];
  let fence = false;
  lines.forEach((raw, index) => {
    if (/^\s*```/.test(raw)) {
      fence = !fence;
      return;
    }
    if (fence || !raw.trim() || /^\s*(?:[-*_=]{3,}|\|.*)\s*$/.test(raw)) return;
    const head = /^\s*#{1,6}\s/.test(raw) || /^\s*\*\*[^*]+\*\*\s*$/.test(raw);
    usable.push({ idx: index + offset, raw, head, words: plainLine(raw) });
  });

  const couldBe = (words: string) => declared || FAILED.test(words);

  for (let k = 0; k < usable.length; k += 1) {
    const line = usable[k]!;
    const bare = line.words.replace(/^[\d.)\s]+/, '');
    if (!VERDICT.test(bare)) continue;
    const after = bare.replace(VERDICT, '').replace(/^[^A-Za-z0-9“"'`]*[:—–-]?\s*/, '');
    if (!line.head && after.length > 12) {
      const title = sentence(after);
      removeLabelledTitle(drop, edits, line.idx, after, title);
      return {
        title,
        ...(couldBe(after) ? { couldNot: true } : {}),
        body: bodyAfter(allLines, drop, edits),
      };
    }
    const next = usable[k + 1];
    if (line.head && after.length > 24) {
      const title = sentence(after);
      removeLabelledTitle(drop, edits, line.idx, after, title);
      return {
        title,
        ...(couldBe(after) ? { couldNot: true } : {}),
        body: bodyAfter(allLines, drop, edits),
      };
    }
    if (next && !next.head) {
      const title = sentence(next.words);
      removeTitle(drop, edits, next, title);
      return {
        title,
        ...(couldBe(next.words) ? { couldNot: true } : {}),
        body: bodyAfter(allLines, drop, edits),
      };
    }
  }

  const good = (line: UsableLine) =>
    !LABEL.test(line.raw.trim())
    && !/:$/.test(line.words)
    && !THINKING.test(line.words)
    && !JUNK.test(line.words)
    && /[a-z]{2}/i.test(line.words);
  const isItem = (line: UsableLine) => /^\s*(?:[-*+•]|\d+[.)])\s/.test(line.raw);
  const prose = usable.find((line) =>
    !line.head && !isItem(line) && good(line) && line.words.split(/\s+/).length >= 4);
  const list = usable.findIndex((line) => !line.head && isItem(line) && good(line));
  const early = prose && (list < 0 || prose.idx < usable[list]!.idx);
  if (early && prose) {
    const title = sentence(prose.words);
    removeTitle(drop, edits, prose, title);
    return {
      title,
      ...(couldBe(prose.words) ? { couldNot: true } : {}),
      body: bodyAfter(allLines, drop, edits),
    };
  }
  if (list >= 0) {
    const run: { entry: UsableLine; word: string }[] = [];
    for (let k = list; k < usable.length && isItem(usable[k]!) && !usable[k]!.head && run.length < 3; k += 1) {
      const entry = usable[k]!;
      if (good(entry)) run.push({ entry, word: entry.words.replace(/[.;,]$/, '') });
    }
    if (run.length > 0) {
      let joined = run[0]!.word;
      const used: UsableLine[] = [run[0]!.entry];
      for (const more of run.slice(1)) {
        if (`${joined}, ${more.word}`.length <= 110) {
          joined = `${joined}, ${more.word}`;
          used.push(more.entry);
        } else break;
      }
      for (const entry of used) drop.add(entry.idx);
      return {
        title: sentence(joined, 110),
        ...(couldBe(joined) ? { couldNot: true } : {}),
        body: bodyAfter(allLines, drop, edits),
      };
    }
  }
  if (prose) {
    const title = sentence(prose.words);
    removeTitle(drop, edits, prose, title);
    return {
      title,
      ...(couldBe(prose.words) ? { couldNot: true } : {}),
      body: bodyAfter(allLines, drop, edits),
    };
  }
  return { body: text };
}
