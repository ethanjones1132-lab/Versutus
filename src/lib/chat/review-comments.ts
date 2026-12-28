/**
 * A file's patch as lines a person can comment on, and the one message the
 * comments become. docs/plans/2026-12-28-review-code-changes.md.
 */

export type PatchLineKind = 'added' | 'removed' | 'context' | 'hunk' | 'meta';

export type PatchLine = {
  /** Position in the patch, unique within one file. */
  index: number;
  kind: PatchLineKind;
  /** The line without its +, − or space sign. */
  text: string;
  /** The new file's line for added and unchanged lines, the old file's for removed ones. */
  line?: number;
};

export type ReviewComment = {
  path: string;
  index: number;
  kind: PatchLineKind;
  line?: number;
  code: string;
  words: string;
};

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Read a unified patch into lines. Header lines are kept as `meta`, never commentable. */
export function patchLines(patch: string): PatchLine[] {
  const out: PatchLine[] = [];
  let oldLine = 0;
  let newLine = 0;
  let inHunk = false;
  const rows = patch.replace(/\n$/, '').split('\n');
  rows.forEach((raw, index) => {
    const hunk = HUNK.exec(raw);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      inHunk = true;
      out.push({ index, kind: 'hunk', text: raw });
      return;
    }
    if (!inHunk || raw.startsWith('\\')) {
      out.push({ index, kind: 'meta', text: raw });
      return;
    }
    if (raw.startsWith('+')) {
      out.push({ index, kind: 'added', text: raw.slice(1), line: newLine });
      newLine += 1;
    } else if (raw.startsWith('-')) {
      out.push({ index, kind: 'removed', text: raw.slice(1), line: oldLine });
      oldLine += 1;
    } else if (raw.startsWith(' ') || raw === '') {
      out.push({ index, kind: 'context', text: raw.slice(1), line: newLine });
      oldLine += 1;
      newLine += 1;
    } else {
      // A new file's header after a hunk (one patch can hold several files).
      inHunk = raw.startsWith('diff --git ') ? false : inHunk;
      out.push({ index, kind: 'meta', text: raw });
    }
  });
  return out;
}

/** Only a line of the file can carry a comment. */
export function canComment(line: PatchLine): boolean {
  return line.kind === 'added' || line.kind === 'removed' || line.kind === 'context';
}

const QUOTE_MAX = 160;

function where(comment: ReviewComment): string {
  if (comment.line === undefined) return comment.path;
  const kind = comment.kind === 'added' ? 'added' : comment.kind === 'removed' ? 'removed, old file' : 'unchanged';
  return `${comment.path}, line ${comment.line} (${kind})`;
}

function quote(code: string): string {
  const one = code.replace(/\s+/g, ' ').trim();
  const cut = one.length > QUOTE_MAX ? `${one.slice(0, QUOTE_MAX - 1)}…` : one;
  return cut ? `: \`${cut.replace(/`/g, "'")}\`` : '';
}

/** The comments, in file and line order, as one message for the agent. */
export function reviewMessage(comments: ReviewComment[]): string {
  const sorted = [...comments].sort((a, b) => (a.path === b.path ? a.index - b.index : a.path < b.path ? -1 : 1));
  const entries = sorted.map((comment, at) => {
    const words = comment.words.trim().replace(/\n+/g, '\n   ');
    return `${at + 1}. ${where(comment)}${quote(comment.code)}\n   ${words}`;
  });
  return ['I read your changes. Please act on these comments:', '', ...entries].join('\n');
}
