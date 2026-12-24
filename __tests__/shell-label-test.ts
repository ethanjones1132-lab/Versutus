import { promptFolder, shellName } from '@/lib/terminal/shell-label';
import { applyFrame, emptyScreen } from '@/lib/terminal/screen';

const screen = (rows: string[], y = rows.length - 1, alt = false) => ({
  ...applyFrame(emptyScreen(80, 4), {
    full: true,
    cols: 80,
    rows: 4,
    cursor: { x: 0, y, visible: true },
    lines: rows.map((t, i) => ({ y: i, runs: [{ t }] })),
  }),
  alt,
});

test('a long path to a shell is shown as the shell’s name', () => {
  expect(shellName('C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')).toBe('PowerShell');
  expect(shellName('Administrator: C:\\Program Files\\PowerShell\\7\\pwsh.exe')).toBe('pwsh');
  expect(shellName('C:\\Windows\\system32\\cmd.exe')).toBe('cmd');
  expect(shellName('/usr/bin/bash')).toBe('bash');
  expect(shellName('/bin/zsh')).toBe('zsh');
  expect(shellName('npm test')).toBe('npm test');
  expect(shellName('')).toBe('Terminal');
});

test('the folder comes from the nearest prompt at or above the cursor', () => {
  expect(promptFolder(screen(['PS C:\\Projects\\Versutus> git status', 'clean']))).toBe('C:\\Projects\\Versutus');
  expect(promptFolder(screen(['C:\\Work>dir', 'file', 'D:\\Other>']))).toBe('D:\\Other');
  expect(promptFolder(screen(['me@pc:~/app$ ls']))).toBe('~/app');
  expect(promptFolder(screen(['just output']))).toBeUndefined();
  expect(promptFolder(screen(['PS C:\\A>'], 0, true))).toBeUndefined();
});

test('a shell named without a path is the same shell', () => {
  expect(shellName('powershell.exe')).toBe('PowerShell');
  expect(shellName('PowerShell')).toBe('PowerShell');
  expect(shellName('pwsh.exe')).toBe('pwsh');
  expect(shellName('cmd.exe')).toBe('cmd');
  expect(shellName('bash')).toBe('bash');
  expect(shellName('zsh.exe')).toBe('zsh');
  expect(shellName('mycmd.exe')).toBe('mycmd.exe');
});
