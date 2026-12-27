import type { CronTurn } from '@/lib/gateway/cron';
import { plainLine } from '@/lib/routines/day-words';

/** One thing a Bot did on the way: words it wrote, or a tool it used. */
export type OwnStep = { id: string; tool?: string; text: string };

export type OwnResult = { asked: string; answer: string; steps: OwnStep[]; toolsUsed: number };

/** A Bot told to stay silent when all is well answers with only this mark. */
const SILENT = /^\W*(?:silent|no[_ ]reply)\W*$/i;

const short = (text: string) => {
  const line = plainLine(text.split('\n').find((part) => part.trim()) ?? '');
  return line.length > 160 ? `${line.slice(0, 159)}…` : line;
};

/**
 * What a Bot's own run comes to. The Bot keeps every turn, so the last words
 * it wrote are the answer, the first it was given are what it was asked, and
 * the rest is how it got there.
 */
export function ownResult(turns: readonly CronTurn[], open: boolean): OwnResult {
  const asked = turns.find((turn) => turn.role === 'user' && turn.text.trim());
  let last: CronTurn | undefined;
  for (const turn of turns) if (turn.role === 'assistant' && turn.text.trim()) last = turn;
  // Words said before more work are a step, not the answer.
  const answer = !open && last && !last.toolName ? last : undefined;
  const steps: OwnStep[] = [];
  let toolsUsed = 0;
  turns.forEach((turn, at) => {
    if (turn === asked || turn === answer || turn.role !== 'assistant') return;
    const id = turn.id || String(at);
    if (turn.text.trim()) steps.push({ id, text: short(turn.text) });
    if (turn.toolName) {
      toolsUsed += 1;
      steps.push({ id: `${id}-tool`, tool: turn.toolName, text: '' });
    }
  });
  const words = answer?.text.trim() ?? '';
  return {
    asked: asked?.text.trim() ?? '',
    answer: SILENT.test(words) ? 'Nothing to report.' : words,
    steps,
    toolsUsed,
  };
}
