import { stepWords, summarize, type Step } from '@/lib/chat/step-words';
import type { ChatToolCall } from '@/lib/gateway/types';

const call = (name: string, detail?: unknown): ChatToolCall => ({
  name,
  status: 'complete',
  ...(detail === undefined ? {} : { detail: typeof detail === 'string' ? detail : JSON.stringify(detail) }),
});

const step = (patch: Partial<Step> = {}): Step => ({
  key: 'k', kind: 'work', label: 'Ran a command', state: 'done', count: 1, calls: [], ...patch,
});

describe('known tools read as plain words', () => {
  test.each([
    ['read_file', { path: 'C:\\Users\\me\\docs\\notes.md' }, 'Read notes.md'],
    ['Read', { file_path: '/home/me/a.ts' }, 'Read a.ts'],
    ['write_file', { path: 'out/report.csv' }, 'Wrote report.csv'],
    ['Edit', { filePath: 'src/app.tsx' }, 'Edited app.tsx'],
    ['patch', { path: 'src/app.tsx' }, 'Edited app.tsx'],
    ['list_files', { path: 'Documents/November' }, 'Opened the November folder'],
    ['search_files', { pattern: 'x' }, 'Searched files'],
    ['Grep', {}, 'Searched files'],
    ['terminal', { command: 'ls' }, 'Ran a command'],
    ['Bash', {}, 'Ran a command'],
    ['shell', {}, 'Ran a command'],
    ['web_search', { query: 'cabins' }, 'Searched the web'],
    ['web_extract', { urls: ['https://www.example.com/a?b=1'] }, 'Opened example.com'],
    ['WebFetch', { url: 'https://docs.expo.dev/x' }, 'Opened docs.expo.dev'],
    ['browser_navigate', { url: 'https://example.org' }, 'Opened example.org'],
    ['image_generate', {}, 'Made a picture'],
    ['vision_analyze', {}, 'Looked at a picture'],
    ['memory', { action: 'add' }, 'Saved to memory'],
    ['memory', {}, 'Used memory'],
    ['todo', {}, 'Used the to-do list'],
    ['skill_view', { name: 'pdf' }, 'Used the pdf skill'],
    ['browser_click', {}, 'Used the browser'],
  ])('%s', (name, args, done) => {
    expect(stepWords(call(name, args)).done).toBe(done);
  });

  test('running and failed forms', () => {
    const words = stepWords(call('read_file', { path: 'scan-03.pdf' }));
    expect(words.running).toBe('Reading scan-03.pdf');
    expect(words.failed).toBe('Couldn’t read scan-03.pdf');
  });

  test('an unknown tool shows its name tidied, never a guess', () => {
    expect(stepWords(call('calendar_lookup')).done).toBe('Used calendar lookup');
    expect(stepWords(call('mcp__gmail__searchThreads')).done).toBe('Used search threads');
  });

  test('broken or half-arrived JSON never throws and never shows raw', () => {
    for (const detail of ['{"path": "C:/a/no', '{', '[1,', '{"command":"rm -rf', 'null']) {
      const words = stepWords(call('read_file', detail));
      expect(words.done).toBe('Read a file');
    }
  });

  test('a path whose value arrived whole is used from a cut-off argument string', () => {
    expect(stepWords(call('write_file', '{"path":"a/b/plan.md","content":"# Pl')).done).toBe('Wrote plan.md');
  });

  test('a tool’s own prose is not mistaken for a file name', () => {
    expect(stepWords(call('read_file', 'Permission denied while opening the file.')).done).toBe('Read a file');
  });
});

describe('summarize', () => {
  test('one step says what it was, with its time', () => {
    expect(summarize([step({ ms: 41000 })])).toBe('Ran a command, 41 s');
  });
  test('steps of one kind are counted by their noun', () => {
    const read = (n: number) => step({ label: `Read ${n} files`, group: 'read', count: n });
    expect(summarize([step({ kind: 'thought', label: 'Thought it through' }), read(6)], 41000)).toBe('6 files read, 41 s');
  });
  test('mixed steps are counted as steps', () => {
    const steps = [step({ group: 'command' }), step({ group: 'read' }), step(), step(), step()];
    expect(summarize(steps, 41000)).toBe('5 steps, 41 s');
  });
  test('no known time, no number', () => {
    expect(summarize([step(), step()])).toBe('2 steps');
  });
  test('the total is the sum of the known times, and long ones read in minutes', () => {
    expect(summarize([step({ ms: 61000 }), step({ ms: 4000 }), step()])).toBe('3 steps, 1 min 5 s');
  });
});
