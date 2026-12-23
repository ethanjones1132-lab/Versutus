export function stopsTheGate(text) {
  const plain = text.replace(/["'\x60^]/g, '').replace(/\\/g, '/');
  return /(?:^|[\s/;|&])(?:cli\.mjs|versutus-gate)\s+service\s+(?:stop|restart|uninstall)\b/i.test(plain);
}

export function shellCommand(text, { platform = process.platform, shell = process.env.VERSUTUS_SHELL } = {}) {
  const command = shell || (platform === 'win32' ? 'powershell.exe' : process.env.SHELL || '/bin/bash');
  if (/(^|[\\/])cmd(?:\.exe)?$/i.test(command)) return { command, args: ['/d', '/s', '/c', text] };
  if (!/(^|[\\/])(?:powershell|pwsh)(?:\.exe)?$/i.test(command)) return { command, args: ['-lc', text] };
  const script = `$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$global:LASTEXITCODE=0
${text}
$versutusOk=$?
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
if (-not $versutusOk) { exit 1 }
exit 0`;
  return { command, args: ['-NoLogo', '-NonInteractive', '-Command', script] };
}
