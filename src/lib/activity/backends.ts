/** What Activity calls a backend, and the monogram it wears where a Bot's face would be. */
import type { ActivityCoverage } from '@/lib/gateway/activity-feed';

type Backend = { id: string; label: string };

const KNOWN: Record<string, string> = {
  opencode: 'OpenCode',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  hermes: 'Hermes',
  openclaw: 'OpenClaw',
};

const known = (value: string | undefined) => KNOWN[value?.trim().toLowerCase().replace(/-local$/, '') ?? ''];

/** A known adapter's proper name; anything else is the Gate's label unchanged. */
export function backendName(label: string | undefined, id: string): string {
  return known(label) ?? known(id) ?? (label || id);
}

/** Names by id. Two that would read the same both keep the Gate's own labels. */
export function backendNames(backends: readonly Backend[]): Map<string, string> {
  const proper = backends.map((backend) => backendName(backend.label, backend.id));
  return new Map(
    backends.map((backend, index) => {
      const shared = proper.indexOf(proper[index]) !== proper.lastIndexOf(proper[index]);
      return [backend.id, shared ? backend.label || backend.id : proper[index]];
    }),
  );
}

/** The first letters of the first two words, an inner capital starting a word. */
export function backendMark(name: string): string {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_-]+/).filter(Boolean);
  return words.slice(0, 2).map((word) => word[0].toUpperCase()).join('');
}

/** One mark per backend; a later one that collides takes its name's first two letters. */
export function backendMarks(backends: readonly Backend[]): Map<string, string> {
  const marks = new Map<string, string>();
  const used = new Set<string>();
  for (const [id, name] of backendNames(backends)) {
    let mark = backendMark(name);
    if (used.has(mark)) mark = name.slice(0, 1).toUpperCase() + name.slice(1, 2).toLowerCase();
    used.add(mark);
    marks.set(id, mark);
  }
  return marks;
}

export type BackendBook = {
  name(id?: string | null): string | undefined;
  mark(id?: string | null): string | undefined;
};

/** Built over the whole list, so a backend reads the same everywhere on the page. */
export function backendBook(backends: readonly Backend[]): BackendBook {
  const names = backendNames(backends);
  const marks = backendMarks(backends);
  const listed = (id?: string | null) => (id && id !== 'unknown' ? id : undefined);
  const name = (id?: string | null) => {
    const key = listed(id);
    return key ? (names.get(key) ?? backendName(undefined, key)) : undefined;
  };
  return {
    name,
    mark: (id) => {
      const key = listed(id);
      return key ? (marks.get(key) ?? backendMark(name(key)!)) : undefined;
    },
  };
}

/** The title the Gate gives a chat that has none. */
export const UNTITLED_SESSION = 'Session';

export const untitledName = (who: string | undefined) => (who ? `${who} chat` : 'Untitled chat');

/** One sentence for everything that could not be read, or nothing. */
/** Whose newer work had not arrived when the page stopped asking for it. */
export function behindLine(backends: readonly ActivityCoverage[]): string | undefined {
  const names = backendNames(backends);
  const behind = backends.filter((backend) => backend.reading).map((backend) => names.get(backend.id)!);
  return behind.length ? `Newer ${behind.join(' and ')} work is still being read.` : undefined;
}

export function gapLine(
  backends: readonly ActivityCoverage[],
  noun: 'work' | 'routines' = 'work',
): string | undefined {
  const names = backendNames(backends);
  // A backend with no routines at all is not missing any.
  const gaps = backends.filter(
    (backend) => backend.status !== 'complete' && !(noun === 'routines' && backend.status === 'unavailable'),
  );
  if (!gaps.length) return undefined;
  const said = gaps.map((backend) => names.get(backend.id)!);
  const last = said.pop()!;
  const list = said.length ? `${said.join(', ')} and ${last}` : last;
  return `${gaps.some((backend) => backend.status === 'partial') ? `Some ${list}` : list} ${noun} could not be read.`;
}
