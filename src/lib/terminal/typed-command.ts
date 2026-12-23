import { rowText, type ScreenModel } from './screen';

export type RunFolder = { environmentId: string; root: number; label: string; path: string };
export type Echo = { command: string; prompt: string };

export function folderFromPrompt(prompt: string, folders: RunFolder[]) {
  const canonical = (value: string) => {
    const path = value.replace(/\\/g, '/').replace(/\/+$/, '');
    return /^[A-Za-z]:/.test(path) ? path.toLowerCase() : path;
  };
  const cwd = canonical(
    prompt
      .replace(/^PS\s+/i, '')
      .replace(/[>#$%]\s*$/, '')
      .trim(),
  );
  return folders
    .filter(({ path }) => path && (cwd === canonical(path) || cwd.startsWith(canonical(path) + '/')))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

// Only a visible, unedited shell prompt and a matching echo can become an offer.
export function createTypedCommand() {
  let prompt = '',
    command = '',
    invalid = false;
  let pending: Echo | null = null,
    confirmed: Echo | null = null;
  let until = 0;
  const reset = () => {
    prompt = '';
    command = '';
    invalid = false;
  };
  const clear = () => {
    reset();
    pending = null;
    confirmed = null;
  };
  function screen(next: ScreenModel) {
    if (next.alt) {
      clear();
      return;
    }
    if (!pending) return;
    if (Date.now() > until) {
      pending = null;
      return;
    }
    const expected = (pending.prompt + pending.command).trimEnd();
    if (next.lines.some((row) => rowText(row).trimEnd() === expected)) {
      confirmed = pending;
      pending = null;
    }
  }
  function keys(data: string, next: ScreenModel) {
    if (next.alt) {
      clear();
      return;
    }
    if (data.includes('\x1b') && data !== '\x1b') invalid = true;
    for (const key of data) {
      if (key === '\r' || key === '\n') {
        if (!invalid && prompt && command.trim()) {
          pending = { command, prompt };
          until = Date.now() + 1500;
          screen(next);
        }
        reset();
      } else if (key === '\x03' || (key === '\x1b' && data.length === 1)) reset();
      else if (key === '\b' || key === '\x7f') {
        if (!command) invalid = true;
        command = Array.from(command).slice(0, -1).join('');
      } else if (key < ' ') invalid = true;
      else if (!invalid) {
        if (!prompt) {
          const { x, y } = next.cursor;
          prompt = rowText(next.lines[y] ?? [])
            .padEnd(x)
            .slice(0, x);
          if (
            !next.cursor.visible ||
            !/[>#$%]\s*$/.test(prompt) ||
            /password|passphrase|secret|token|pin code/i.test(prompt)
          )
            invalid = true;
        }
        if (prompt.length + command.length + key.length >= next.cols) invalid = true;
        if (!invalid) command += key;
      }
      if (invalid) command = '';
    }
  }
  return { keys, screen, last: () => confirmed, clear };
}
