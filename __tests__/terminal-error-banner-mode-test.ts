import {readFileSync} from 'node:fs';

test('Diagnostics offers the failed check again, with its summary and output',()=>{
  const checks = readFileSync('src/components/tools/gateway-checks.tsx','utf8');
  expect(checks).toContain('setLastFailedCommand(command)');
  expect(checks).toContain('runGatewayCommand(lastFailedCommand)');
  expect(checks).toContain('lastSummary={commandOutput || undefined}');
  expect(checks).toContain('affected="Command"');
});
test('the independent shell error has its own retry',()=>{
  const terminal = readFileSync('src/components/tools/terminal-full.tsx','utf8');
  expect(terminal).toContain("action={shell.endedNote ? 'New shell' : 'Reconnect'}");
  expect(terminal).toContain('onPress={() => void startTerminal()}');
});
