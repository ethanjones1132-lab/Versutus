declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(...parts: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

const councilRoute = () => readSource('src', 'app', 'council.tsx');
test('the route hosts the same panel as Tools, with independent answers and a legacy sweep', () => {
  const panel = readSource('src','components','tools','council-panel.tsx');
  expect(councilRoute()).toContain('<CouncilPanel');
  expect(panel).toContain('sweepPendingRooms');
  expect(panel).not.toMatch(/botGroups\.(create|send)/);
  expect(panel).toContain('Open the chat');
  expect(panel).toContain('Sum it up for me');
  expect(panel).toContain('Clipboard.setStringAsync');
});
