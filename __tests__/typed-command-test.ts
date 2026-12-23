import { createTypedCommand, folderFromPrompt } from '@/lib/terminal/typed-command';
import { emptyScreen } from '@/lib/terminal/screen';
function frame(text = 'PS C:\\Projects> ', echo = '') {
  const screen = emptyScreen();
  screen.lines[0] = [{ t: text + echo }];
  screen.cursor.x = text.length + echo.length;
  return screen;
}
test('only offers the confirmed echo, including after Enter and backspace', () => {
  const t = createTypedCommand();
  t.keys('npm tesx\x7ft\r', frame());
  expect(t.last()).toBeNull();
  t.screen(frame(undefined, 'npm test'));
  expect(t.last()?.command).toBe('npm test');
  t.keys('secret\r', frame('Password: '));
  t.screen(frame('Password: ', 'secret'));
  expect(t.last()?.command).toBe('npm test');
});
test.each(['\t', '\x1b[A', '\x01'])('uncertain editing %s and full-screen apps give no offer', (key) => {
  const t = createTypedCommand();
  t.keys(key + 'ls\r', frame());
  t.screen(frame(undefined, 'ls'));
  t.keys('ls\r', { ...frame(), alt: true });
  t.screen(frame(undefined, 'ls'));
  expect(t.last()).toBeNull();
});
test('folder boundaries are respected', () => {
  const folders = ['C:\\Projects', 'C:\\Projects\\Versutus', 'C:\\Projects\\Versutus\\ga'].map((path, root) => ({
    path,
    root,
    environmentId: 'x',
    label: path,
  }));
  expect(folderFromPrompt('PS C:\\Projects\\Versutus\\gate> ', folders)).toEqual(folders[1]);
});
test('a matching line in scrollback is not proof that hidden keys echoed at the prompt', () => {
  const t = createTypedCommand();
  const screen = frame('> ', 'hidden');
  screen.lines[1] = [{ t: '> ' }];
  screen.cursor = { x: 2, y: 1, visible: true };
  t.keys('hidden\r', screen);
  t.screen(screen);
  expect(t.last()).toBeNull();
});
test('an echo on the original prompt row still confirms a command after the cursor moves', () => {
  const t = createTypedCommand();
  t.keys('npm test\r', frame());
  const next = frame(undefined, 'npm test');
  next.cursor = { x: 0, y: 1, visible: true };
  t.screen(next);
  expect(t.last()?.command).toBe('npm test');
});
