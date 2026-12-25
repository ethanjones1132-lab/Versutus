// ─── A tool call in plain words ────────────────────────────────────
// Pure. A step's name comes from the tool and, where they can be read, its
// arguments. Nothing is guessed: an unknown tool shows its own name tidied,
// and arguments that are broken or half-arrived give no file name rather than
// raw text.

import type { ChatToolCall } from '@/lib/gateway/types';

export type Step = {
  key: string;
  kind: 'thought' | 'work';
  label: string;
  detail?: string;
  ms?: number;
  state: 'running' | 'done' | 'failed';
  count: number;
  calls: ChatToolCall[];
  /** The kind of work, so like steps can be counted together. */
  group?: string;
};

export type StepWords = {
  running: string;
  done: string;
  failed: string;
  group?: string;
  /** What the step was done to (a file name, a site), when the arguments say. */
  target?: string;
};

type Args = Record<string, unknown>;

const ARG_KEYS = ['path', 'file_path', 'filePath', 'filename', 'notebook_path', 'target_file', 'url', 'name', 'skill', 'action'];

/**
 * The arguments a call was made with, as far as they can be trusted. Cut-off
 * JSON (a stream still arriving, or a saved 200-character slice) gives only the
 * values whose closing quote arrived.
 */
function readArgs(detail: string | undefined): Args {
  const text = detail?.trim();
  if (!text) return {};
  if (text.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(text);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Args) : {};
    } catch {
      const out: Args = {};
      for (const key of ARG_KEYS) {
        const match = text.match(new RegExp(`[{,]\\s*"${key}"\\s*:\\s*("(?:[^"\\\\]|\\\\.)*")`));
        if (!match) continue;
        try {
          out[key] = JSON.parse(match[1]);
        } catch {
          // An escape cut in half: the value did not arrive whole.
        }
      }
      return out;
    }
  }
  // A bare path, as some gateways report a file tool. Prose has spaces.
  return /^[^\s{}[\]"]{1,200}$/.test(text) && /[\\/]|\.[A-Za-z0-9]{1,6}$/.test(text) ? { path: text } : {};
}

function text(args: Args, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = args[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

/** The last part of a path: names only, never whole paths, in a label. */
function baseName(path: string | undefined): string | undefined {
  return path?.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || undefined;
}

function hostName(args: Args): string | undefined {
  const urls = args.urls;
  const raw = text(args, 'url') ?? (Array.isArray(urls) && typeof urls[0] === 'string' ? urls[0] : undefined);
  const host = raw?.match(/^[a-z][a-z0-9+.-]*:\/\/([^/?#\s]+)/i)?.[1];
  return host?.replace(/^.*@/, '').replace(/^www\./, '') || undefined;
}

/** `mcp__gmail__searchThreads` → `search threads`. */
function tidyName(name: string): string {
  return name
    .replace(/^mcp__.+?__/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_.\-:]+/g, ' ')
    .trim()
    .toLowerCase() || 'a tool';
}

function words(group: string, running: string, done: string, failed: string, target?: string): StepWords {
  return { group, running, done, failed, ...(target ? { target } : {}) };
}

/** A file tool: the same three forms around a file name, or "a file". */
function fileWords(group: string, verbs: [string, string, string], args: Args): StepWords {
  const file = baseName(text(args, 'path', 'file_path', 'filePath', 'filename', 'notebook_path', 'target_file'));
  const what = file ?? 'a file';
  return words(group, `${verbs[0]} ${what}`, `${verbs[1]} ${what}`, `Couldn’t ${verbs[2]} ${what}`, file);
}

function pageWords(args: Args): StepWords {
  const host = hostName(args);
  const what = host ?? 'a page';
  return words('page', `Opening ${what}`, `Opened ${what}`, `Couldn’t open ${what}`, host);
}

export function stepWords(call: ChatToolCall): StepWords {
  const name = call.name.toLowerCase().replace(/^functions[._]/, '');
  const args = readArgs(call.detail);
  switch (name) {
    case 'read':
    case 'read_file':
      return fileWords('read', ['Reading', 'Read', 'read'], args);
    case 'write':
    case 'write_file':
    case 'create':
    case 'create_file':
      return fileWords('write', ['Writing', 'Wrote', 'write'], args);
    case 'edit':
    case 'edit_file':
    case 'multiedit':
    case 'notebookedit':
    case 'patch':
    case 'apply_patch':
      return fileWords('edit', ['Editing', 'Edited', 'edit'], args);
    case 'list':
    case 'ls':
    case 'list_files':
    case 'list_dir':
    case 'list_directory': {
      const folder = baseName(text(args, 'path', 'directory', 'dir'));
      const usable = folder && folder !== '.' && folder !== '..' ? folder : undefined;
      const what = usable ? `the ${usable} folder` : 'a folder';
      return words('list', `Opening ${what}`, `Opened ${what}`, `Couldn’t open ${what}`, usable);
    }
    case 'search':
    case 'search_files':
    case 'grep':
    case 'glob':
      return words('search', 'Searching files', 'Searched files', 'Couldn’t search files');
    case 'terminal':
    case 'bash':
    case 'shell':
    case 'exec':
    case 'exec_command':
    case 'run_command':
    case 'execute_command':
    case 'execute_code':
    case 'process':
      return words('command', 'Running a command', 'Ran a command', 'A command failed');
    case 'web_search':
    case 'websearch':
      return words('web', 'Searching the web', 'Searched the web', 'Couldn’t search the web');
    case 'web_extract':
    case 'webfetch':
    case 'web_fetch':
    case 'open_url':
    case 'fetch_url':
    case 'browser_navigate':
      return pageWords(args);
    case 'image_generate':
    case 'generate_image':
      return words('image', 'Making a picture', 'Made a picture', 'Couldn’t make a picture');
    case 'vision_analyze':
    case 'view_image':
      return words('look', 'Looking at a picture', 'Looked at a picture', 'Couldn’t look at a picture');
    case 'memory': {
      const action = text(args, 'action');
      return action === 'add' || action === 'replace'
        ? words('saved', 'Saving to memory', 'Saved to memory', 'Couldn’t save to memory')
        : words('memory', 'Using memory', 'Used memory', 'Couldn’t use memory');
    }
    case 'todo':
    case 'todowrite':
    case 'todoread':
      return words('todo', 'Using the to-do list', 'Used the to-do list', 'Couldn’t use the to-do list');
    case 'skill':
    case 'skill_view':
    case 'skill_manage':
    case 'skills_list': {
      const skill = text(args, 'name', 'skill');
      const what = skill ? `the ${skill} skill` : 'a skill';
      return words('skill', `Using ${what}`, `Used ${what}`, `Couldn’t use ${what}`, skill);
    }
    default: {
      if (name.startsWith('browser')) {
        return words('browser', 'Using the browser', 'Used the browser', 'The browser step failed');
      }
      const tidy = tidyName(call.name);
      return words(`other:${tidy}`, `Using ${tidy}`, `Used ${tidy}`, `${tidy[0].toUpperCase()}${tidy.slice(1)} failed`);
    }
  }
}

/** One and many of what a group counts, for a thread's summary. */
const NOUNS: Record<string, [string, string]> = {
  read: ['file read', 'files read'],
  write: ['file written', 'files written'],
  edit: ['file edited', 'files edited'],
  list: ['folder opened', 'folders opened'],
  search: ['search', 'searches'],
  command: ['command run', 'commands run'],
  web: ['web search', 'web searches'],
  page: ['page opened', 'pages opened'],
  image: ['picture made', 'pictures made'],
  look: ['picture looked at', 'pictures looked at'],
  skill: ['skill used', 'skills used'],
};

/** A time in words; never called for a time that is not known. */
export function durationWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const rest = seconds % 60;
  return rest ? `${Math.floor(seconds / 60)} min ${rest} s` : `${seconds / 60} min`;
}

/** The sum of the times that are known, or nothing when none are. */
export function knownMs(steps: Step[]): number | undefined {
  const known = steps.filter((step) => step.ms !== undefined);
  return known.length ? known.reduce((total, step) => total + step.ms!, 0) : undefined;
}

function summaryWords(steps: Step[]): string {
  if (steps.length === 1) return steps[0].label;
  const work = steps.filter((step) => step.kind === 'work');
  const group = work[0]?.group;
  const noun = group ? NOUNS[group] : undefined;
  if (noun && work.every((step) => step.group === group && step.state === 'done')) {
    const count = work.reduce((total, step) => total + step.count, 0);
    return `${count} ${noun[count === 1 ? 0 : 1]}`;
  }
  return `${steps.length} steps`;
}

/** A thread's one line, with the measured time if there is one. */
export function summarize(steps: Step[], elapsedMs?: number): string {
  const ms = elapsedMs ?? knownMs(steps);
  return ms === undefined ? summaryWords(steps) : `${summaryWords(steps)}, ${durationWords(ms)}`;
}
