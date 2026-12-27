import type { CronTurn } from '@/lib/gateway/cron';
import { ownResult } from '@/lib/routines/own-run';

const turn = (id: string, role: string, text: string, toolName?: string): CronTurn => ({ id, role, text, toolName });

describe('ownResult', () => {
  const turns = [
    turn('1', 'user', 'Check the instructions.'),
    turn('2', 'assistant', 'Looking at them now.\nMore.', 'read_file'),
    turn('3', 'tool', 'file text'),
    turn('4', 'assistant', '', 'terminal'),
    turn('5', 'assistant', 'Nothing needed changing.'),
  ];

  test('the last words are the answer, and the rest is how it got there', () => {
    expect(ownResult(turns, false)).toEqual({
      asked: 'Check the instructions.',
      answer: 'Nothing needed changing.',
      toolsUsed: 2,
      steps: [
        { id: '2', text: 'Looking at them now.' },
        { id: '2-tool', tool: 'read_file', text: '' },
        { id: '4-tool', tool: 'terminal', text: '' },
      ],
    });
  });

  test('while it runs, nothing is called the answer yet', () => {
    const open = ownResult(turns, true);
    expect(open.answer).toBe('');
    expect(open.steps.at(-1)).toEqual({ id: '5', text: 'Nothing needed changing.' });
  });

  test('a run cut off after a tool has no answer', () => {
    expect(ownResult(turns.slice(0, 2), false).answer).toBe('');
  });

  test('a silent mark is said in words', () => {
    expect(ownResult([turn('1', 'user', 'Go'), turn('2', 'assistant', '[SILENT]')], false).answer).toBe('Nothing to report.');
    expect(ownResult([turn('1', 'user', 'Go'), turn('2', 'assistant', 'NO_REPLY')], false).answer).toBe('Nothing to report.');
  });

  test('nothing recorded', () => {
    expect(ownResult([], false)).toEqual({ asked: '', answer: '', steps: [], toolsUsed: 0 });
  });
});
