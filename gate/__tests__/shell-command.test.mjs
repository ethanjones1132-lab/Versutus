import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { shellCommand, stopsTheGate } from '../core/commands/shell-command.mjs';

test('honours the chosen shell and guards Gate service operations', () => {
  assert.deepEqual(shellCommand('echo a', { shell: 'cmd.exe' }).args, ['/d', '/s', '/c', 'echo a']);
  assert.deepEqual(shellCommand('echo a', { shell: '/bin/zsh' }).args, ['-lc', 'echo a']);
  assert.equal(shellCommand('echo a', { shell: 'C:\\bin\\pwsh.exe' }).args[2], '-Command');
  for (const action of ['stop', 'restart', 'uninstall']) {
    assert.ok(stopsTheGate('node gate/cli.mjs service ' + action));
    assert.ok(stopsTheGate('node ".\\gate\\cli.mjs" service ' + action));
  }
  assert.ok(!stopsTheGate('node gate/cli.mjs service status'));
});

test('real PowerShell reports success, explicit exit and failures', { skip: process.platform !== 'win32' }, () => {
  for (const [text, code] of [['exit 0', 0], ['exit 7', 7], ['Get-Item -LiteralPath Z:\\absent-fixture-not-there', 1], ['NoSuchVerb-Here', 1], ['if (', 1], ['Read-Host', 1], ['"ok" # comment', 0]]) {
    const { command, args } = shellCommand(text, { shell: 'powershell.exe' });
    const result = spawnSync(command, args, { windowsHide: true, timeout: 12000, stdio: 'ignore' });
    assert.equal(result.status, code);
  }
});
