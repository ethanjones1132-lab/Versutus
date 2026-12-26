// Pins for the guards that stop a verification script reporting PASS on nothing
// (VS-234). Each test fails against the shape the script shipped with:
//
//   * a missing handsfree manifest read as `''` and satisfied every
//     "must not contain X" assertion;
//   * `if (!spec.startsWith('@/')) continue` skipped every relative import, so
//     a helper imported as `./helper` was never inspected as a worklet;
//   * `new RegExp('\\bkey\\b')` over raw consumer source counted a key named in
//     a comment or a string as a live consumer;
//   * the smoke:live exit code read `failures` alone, so a run with no token
//     skipped every authenticated check and still exited 0;
//   * the sign-off leg waited for `close`, which a grandchild holding the
//     inherited stdio can prevent forever, so its timeout never fired;
//   * the replay deadline was checked between reads, so a stream that went
//     quiet after the headers never timed out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import {
  codeIdentifierNames,
  deadlineReader,
  importTargetBases,
  killProcessTree,
  missingInspectionInputs,
  serviceDeclarationGaps,
  smokeRunVerdict,
  spawnLeg,
} from '../vacuous-guards.mjs';

// ---------------------------------------------------------------------------
// 1. verify-config: the handsfree service must exist and declare itself.
// ---------------------------------------------------------------------------

test('a missing handsfree manifest is a failure, not a clean sweep of the forbidden-tag checks', () => {
  const gaps = missingInspectionInputs([
    {
      label: 'the handsfree Android manifest',
      path: 'modules/handsfree-voice/android/src/main/AndroidManifest.xml',
      exists: false,
    },
    { label: 'HandsfreeCallService.kt', path: 'HandsfreeCallService.kt', exists: true },
  ]);
  assert.equal(gaps.length, 1, 'exactly the missing input must be reported');
  assert.match(gaps[0], /the handsfree Android manifest/);
  assert.match(gaps[0], /inspect nothing/);
  // Present inputs produce no gaps.
  assert.deepEqual(
    missingInspectionInputs([{ label: 'present', path: 'a.xml', exists: true }]),
    [],
  );
});

test('a manifest with no <service> is refused instead of vacuously passing', () => {
  const realManifest = [
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android">',
    '  <application>',
    '    <service android:name=".HandsfreeCallService" android:exported="false" />',
    '  </application>',
    '</manifest>',
  ].join('\n');
  const realSource = 'class HandsfreeCallService : Service() { }';

  assert.deepEqual(serviceDeclarationGaps(realManifest, realSource), []);

  const noService = '<manifest><application /></manifest>';
  const gaps = serviceDeclarationGaps(noService, realSource);
  assert.equal(gaps.length, 1);
  assert.match(gaps[0], /<service/);

  // An empty file (the old `existsSync ? read : ''` value) is not inspectable either.
  assert.equal(serviceDeclarationGaps('', '').length, 2);
});

// ---------------------------------------------------------------------------
// 2. verify-config: relative and workspace imports are inspected too.
// ---------------------------------------------------------------------------

test('a relative worklet import resolves to its sibling module', () => {
  const file = join('/repo', 'src', 'components', 'chat', 'composer.tsx');

  // The old check bailed here: the specifier does not start with '@/'.
  const relative = importTargetBases(file, './composer-helper', '/repo');
  assert.deepEqual(relative, [resolve(join('/repo', 'src', 'components', 'chat'), 'composer-helper')]);
  assert.equal(relative.length, 1);

  const parent = importTargetBases(file, '../layout/stage', '/repo');
  assert.deepEqual(parent, [resolve(join('/repo', 'src', 'components', 'chat'), '../layout/stage')]);

  // The alias and a workspace-relative path still resolve under src/ and the root.
  assert.deepEqual(importTargetBases(file, '@/lib/stage/mix', '/repo'), [
    join('/repo', 'src', 'lib', 'stage', 'mix'),
  ]);
  assert.deepEqual(importTargetBases(file, 'src/lib/stage/mix', '/repo'), [
    resolve('/repo', 'src/lib/stage/mix'),
  ]);

  // A package ships its own directives; it stays the caller's to skip.
  assert.deepEqual(importTargetBases(file, 'react-native-reanimated', '/repo'), []);
});

// ---------------------------------------------------------------------------
// 3. verify-config: only identifiers in code are consumers.
// ---------------------------------------------------------------------------

test('a context key named only in a comment or a string is not a consumer', async () => {
  const source = [
    '// The This-device card used to read tlsFingerprintChange directly.',
    'const screenTitle = "tlsFingerprintChange banner";',
    'export function ThisDeviceCard({ gateway }) {',
    "  const label = `gatewayRequest: ${gateway.gatewayRequest} requested`;",
    "  return <Text>Don't show tlsFingerprintChange here</Text>;",
    '}',
  ].join('\n');

  const names = await codeIdentifierNames(source, 'this-device-card.tsx');
  assert.equal(names.has('tlsFingerprintChange'), false, 'a comment/string mention is not a consumer');
  assert.equal(names.has('gatewayRequest'), true, 'real code use is still a consumer');
  // The JSX apostrophe in "Don't" must not swallow the code after it: a
  // hand-rolled quote stripper would consume the rest of the block.
  assert.equal(names.has('ThisDeviceCard'), true);
  assert.equal(names.has('Text'), true);

  // A literal that is exactly the key name is code naming the key, not prose.
  const picked = await codeIdentifierNames(
    "type Shown = Pick<GatewayContextValue, 'tlsFingerprintChange'>;",
    'shown.ts',
  );
  assert.equal(picked.has('tlsFingerprintChange'), true);
});

// ---------------------------------------------------------------------------
// 4. smoke:live: a skipped section is a partial run, not a pass.
// ---------------------------------------------------------------------------

test('a smoke run that skipped a whole section is non-zero without --allow-partial', () => {
  // The no-token run: every authenticated check skipped, section empty.
  const skips = 4;
  const emptySections = ['Valid key — connect path'];

  const strict = smokeRunVerdict({ failures: 0, skips, emptySections, partial: false });
  assert.equal(strict.exitCode, 1, 'a fully skipped section must not exit 0');
  assert.match(strict.headline, /PARTIAL RUN/);
  assert.doesNotMatch(strict.headline, /passed/i);
  assert.ok(strict.detail.some((line) => line.includes('Valid key')), 'the skipped section is named');

  const accepted = smokeRunVerdict({ failures: 0, skips, emptySections, partial: true });
  assert.equal(accepted.exitCode, 0, 'an explicit partial run is allowed');
  assert.match(accepted.headline, /PARTIAL RUN/);

  // A token-bearing run that only skipped unadvertised surfaces still passes,
  // and says what it skipped rather than claiming everything ran.
  const healthy = smokeRunVerdict({ failures: 0, skips: 2, emptySections: [], partial: false });
  assert.equal(healthy.exitCode, 0);
  assert.match(healthy.headline, /2 check\(s\) skipped/);

  assert.equal(smokeRunVerdict({ failures: 0, skips: 0 }).exitCode, 0);
  const red = smokeRunVerdict({ failures: 2, skips: 0, emptySections: [], partial: false });
  assert.equal(red.exitCode, 1);
  assert.match(red.headline, /2 check\(s\) failed/);
});

test('smoke:live records the stop result instead of asserting true', async () => {
  // The stop leg is only reachable against a live, agent-capable gateway, so
  // the regression it shipped with is pinned at the call site: `check(...,
  // true)` read as accepted even when the stop threw. This is the shape the
  // finding named (QUALITY-SCAN 2026-10-11, smoke-live-gateway.mts:201-202).
  const source = await readFile(new URL('../smoke-live-gateway.mts', import.meta.url), 'utf8');
  // A comment may quote the old shape to explain the fix; only code counts.
  const code = source.replace(/^\s*\/\*[\s\S]*?\*\//gm, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /check\(\s*['"]runs\.stop accepted['"]\s*,\s*true\s*\)/);
  assert.match(source, /check\(\s*'runs\.stop accepted',\s*stopped !== null/);
  assert.match(source, /const stopped = await withTimeout\('POST runs\/stop'/);
});

// ---------------------------------------------------------------------------
// 5. smoke:signoff: the deadline fires even when a grandchild holds stdio.
// ---------------------------------------------------------------------------

test('a leg whose grandchild keeps the stdio pipes open still times out', async () => {
  const script = [
    "const { spawn } = require('node:child_process');",
    // The grandchild inherits stdout/stderr, exactly like `shell: true` + npm.
    "const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'inherit' });",
    "process.stdout.write(`grandchild ${grandchild.pid}\\n`);",
    'setInterval(() => {}, 1000);',
  ].join('\n');

  const startedAt = Date.now();
  const leg = await spawnLeg(process.execPath, ['-e', script], { timeoutMs: 1200 });
  const elapsedMs = Date.now() - startedAt;

  assert.equal(leg.timedOut, true, 'the deadline must decide the timeout');
  assert.equal(leg.code, null, 'a killed leg has no exit code');
  assert.ok(elapsedMs < 15_000, `the leg resolved after its deadline (${elapsedMs}ms)`);

  // The kill must reach the grandchild too. Left alive it keeps this file's
  // pipes open, and the whole Gate suite then never ends on Linux.
  const grandchild = Number(/grandchild (\d+)/.exec(leg.stdout)?.[1]);
  assert.ok(grandchild > 0, 'the grandchild started before the deadline');
  const alive = () => {
    try {
      process.kill(grandchild, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 40 && alive(); i += 1) await new Promise((done) => setTimeout(done, 50));
  const survived = alive();
  if (survived) process.kill(grandchild, 'SIGKILL');
  assert.equal(survived, false, 'no process outlives the leg');
});

test('killProcessTree reports when it has no process to kill', () => {
  assert.equal(killProcessTree({ pid: undefined }), false);
});

// ---------------------------------------------------------------------------
// 6. replay-probe: the deadline applies during a read.
// ---------------------------------------------------------------------------

test('a read that never returns rejects at the deadline', async () => {
  const never = { read: () => new Promise(() => {}) };
  const stream = deadlineReader(never, 150);

  const startedAt = Date.now();
  await assert.rejects(stream.read(), /deadline of 150ms/);
  assert.ok(Date.now() - startedAt < 10_000, 'the read was abandoned, not waited on');
  // A second read is refused immediately rather than hanging again.
  await assert.rejects(stream.read(), /deadline/);
  stream.disarm();
});

test('a normal read passes through and cancel disarms the deadline', async () => {
  let cancelled = false;
  const chunks = [
    { done: false, value: 'data: one\n\n' },
    { done: true, value: undefined },
  ];
  const reader = {
    read: async () => chunks.shift(),
    cancel: async () => {
      cancelled = true;
    },
  };
  const stream = deadlineReader(reader, 5_000);

  assert.deepEqual(await stream.read(), { done: false, value: 'data: one\n\n' });
  assert.deepEqual(await stream.read(), { done: true, value: undefined });
  await stream.cancel();
  assert.equal(cancelled, true);
});
