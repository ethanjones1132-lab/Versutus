/** How the full-screen terminal names its shell and says where it is. */
import { rowText, type ScreenModel } from './screen';

const SHELLS: Record<string, string> = { powershell: 'PowerShell', pwsh: 'pwsh', cmd: 'cmd', bash: 'bash', zsh: 'zsh' };

export function shellName(title: string) {
  const program = /(?:^|[\\/])(powershell|pwsh|cmd|bash|zsh)(?:\.exe)?\s*$/i.exec(title)?.[1];
  return program ? SHELLS[program.toLowerCase()] : title || 'Terminal';
}

/** PowerShell's prompt, cmd's, then a `user@host:folder$` one. */
const PROMPTS = [
  /^PS ((?:[A-Za-z]:|\/|~)[^>]*)>/,
  /^([A-Za-z]:\\[^>]*)>/,
  /^[\w.-]+@[\w.-]+:((?:~|\/)[^$#]*)[$#]/,
];

export function promptFolder(screen: ScreenModel) {
  // A full-screen program draws its own rows; none of them is a prompt.
  if (screen.alt) return undefined;
  for (let y = screen.cursor.y; y >= 0; y -= 1) {
    const line = rowText(screen.lines[y] ?? []);
    for (const prompt of PROMPTS) {
      const folder = prompt.exec(line)?.[1];
      if (folder) return folder;
    }
  }
  return undefined;
}
