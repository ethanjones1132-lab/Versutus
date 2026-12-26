// Guards against config that looks like a gate but runs nothing.
//
// Two no-op configs shipped in the 2026-08-17/19 cycle: a `coverageThreshold`
// that never executed because `npm test` omitted `--coverage`, and smoke-test
// assertions that had been silently red since 2026-08-05. Both looked correct in
// review. Each check below turns one of those silent classes into a build error.
//
// Run: npx tsx scripts/verify-config.mts
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

import {
  codeIdentifierNames,
  importTargetBases,
  missingInspectionInputs,
  serviceDeclarationGaps,
} from './vacuous-guards.mjs';

const root = resolve(import.meta.dirname, '..');
const requireFromHere = createRequire(import.meta.url);
const failures: string[] = [];

function fail(check: string, detail: string) {
  failures.push(`${check}: ${detail}`);
  console.log(`  FAIL  ${check}\n        ${detail}`);
}

function pass(check: string, detail: string) {
  console.log(`  ok    ${check} — ${detail}`);
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  jest?: {
    coverageThreshold?: Record<string, Record<string, number>>;
    collectCoverageFrom?: string[];
  };
};

// ---------------------------------------------------------------------------
// 1. Every coverageThreshold key must point at files that exist AND are
//    collected. A key that matches nothing makes jest report "Coverage data for
//    X was not found" — which does fail, but only once coverage actually runs.
// ---------------------------------------------------------------------------
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else if (/\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const thresholds = pkg.jest?.coverageThreshold ?? {};
const thresholdKeys = Object.keys(thresholds).filter((key) => key !== 'global');

if (thresholdKeys.length === 0) {
  fail('coverage-threshold-present', 'no per-path coverageThreshold configured; the floor is not defended');
} else {
  for (const key of thresholdKeys) {
    const dir = join(root, key);
    const found = filesUnder(dir);
    if (found.length === 0) {
      fail('coverage-threshold-resolves', `coverageThreshold key "${key}" matches no .ts/.tsx files`);
    } else {
      pass('coverage-threshold-resolves', `"${key}" → ${found.length} files`);
    }
  }
}

// The threshold only runs if something actually passes --coverage.
const runsCoverage = Object.values(pkg.scripts ?? {}).some((cmd) => cmd.includes('--coverage'));
if (!runsCoverage) {
  fail(
    'coverage-threshold-executes',
    'no npm script passes --coverage, so coverageThreshold is dead config and gates nothing',
  );
} else {
  // Follow `verify` one level into the scripts it delegates to.
  const verify = pkg.scripts?.verify ?? '';
  const delegates = [...verify.matchAll(/npm run ([\w:-]+)/g)].map((m) => pkg.scripts?.[m[1]] ?? '');
  const reachesCoverage = [verify, ...delegates].some((cmd) => cmd.includes('--coverage'));
  if (!reachesCoverage) {
    fail('coverage-threshold-executes', '`verify` never reaches a --coverage script, so CI skips the floor');
  } else {
    pass('coverage-threshold-executes', 'verify reaches a --coverage run');
  }
}

// ---------------------------------------------------------------------------
// 2. Every `npm run X` referenced by CI must exist in package.json.
// ---------------------------------------------------------------------------
const ciPath = join(root, '.github', 'workflows', 'ci.yml');
if (!existsSync(ciPath)) {
  fail('ci-scripts-exist', '.github/workflows/ci.yml is missing');
} else {
  const ci = readFileSync(ciPath, 'utf8');
  const referenced = [...ci.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]);
  const missing = referenced.filter((name) => !(pkg.scripts ?? {})[name]);
  if (missing.length > 0) {
    fail('ci-scripts-exist', `CI runs scripts that do not exist: ${[...new Set(missing)].join(', ')}`);
  } else {
    pass('ci-scripts-exist', `${new Set(referenced).size} referenced scripts all defined`);
  }
}

// ---------------------------------------------------------------------------
// 3. AGENTS.md tells every agent which Expo docs to read. If it drifts from the
//    installed SDK, every agent reads the wrong API surface -- which is exactly
//    what happened when the app moved to 57 and AGENTS.md still said 56.
// ---------------------------------------------------------------------------
const agentsPath = join(root, 'AGENTS.md');
if (!existsSync(agentsPath)) {
  fail('agents-md-expo-version', 'AGENTS.md is missing');
} else {
  const agents = readFileSync(agentsPath, 'utf8');
  const cited = agents.match(/docs\.expo\.dev\/versions\/v(\d+)/);
  const installed = (pkg.dependencies?.expo ?? '').match(/(\d+)/);
  if (!cited) {
    fail('agents-md-expo-version', 'AGENTS.md cites no https://docs.expo.dev/versions/vNN URL');
  } else if (!installed) {
    fail('agents-md-expo-version', 'package.json has no resolvable expo dependency version');
  } else if (cited[1] !== installed[1]) {
    fail(
      'agents-md-expo-version',
      `AGENTS.md cites Expo v${cited[1]} but package.json installs expo ${pkg.dependencies?.expo}`,
    );
  } else {
    pass('agents-md-expo-version', `both on Expo ${cited[1]}`);
  }
}

// ---------------------------------------------------------------------------
// 4. Every key on GatewayContextValue must be consumed by a screen, component
//    or hook. `tlsFingerprintChange` shipped exposed and rendered by nothing:
//    the provider computed a fingerprint mismatch, blocked the connect and
//    returned, leaving the gateway unconnectable with no UI to resolve it.
//    A context key with no consumer is perfectly well-typed, so only this
//    catches it.
// ---------------------------------------------------------------------------

/** Keys consumed inside the provider itself. Written-down exceptions only. */
const CONTEXT_KEYS_WITHOUT_COMPONENT_CONSUMER = new Set<string>([
  // Passed into the slash-command execution context as
  // `runTask: (prompt, onEvent) => …` rather than destructured from useGateway.
  'runTask',
  // Slash commands and retryCommand still run through the provider. The
  // Workbench's independent PC commands no longer call this chat API.
  'runAgentCommand',
  // The relay page hands the whole context to the pairing session, which lives
  // in src/lib/relay/pairing-session.ts and calls it when a PC is paired again.
  'replaceGatewayRoute',
  // Read by PcHealthProvider in src/context, which every page uses through
  // usePcHealth.
  'pcAlerts',
]);

function contextKeys(source: string): string[] {
  const start = source.indexOf('type GatewayContextValue = {');
  if (start === -1) return [];

  const keys: string[] = [];
  let depth = 0;
  let parens = 0;

  for (const rawLine of source.slice(start).split('\n')) {
    // Property names live at brace depth 1 and outside any parentheses; a
    // multi-line function signature puts its params at depth 1 too.
    if (depth === 1 && parens === 0) {
      const match = rawLine.trim().match(/^([A-Za-z_$][\w$]*)\??\s*:/);
      if (match) keys.push(match[1]);
    }
    depth += (rawLine.match(/\{/g) ?? []).length;
    depth -= (rawLine.match(/\}/g) ?? []).length;
    parens += (rawLine.match(/\(/g) ?? []).length;
    parens -= (rawLine.match(/\)/g) ?? []).length;
    if (depth === 0 && keys.length > 0) break;
  }

  return [...new Set(keys)];
}

const providerPath = join(root, 'src', 'context', 'gateway-provider.tsx');
if (!existsSync(providerPath)) {
  fail('context-has-no-dead-state', 'src/context/gateway-provider.tsx is missing');
} else {
  const keys = contextKeys(readFileSync(providerPath, 'utf8'));
  if (keys.length < 40) {
    // Guards the parser: a silent parse failure would make this check vacuous.
    fail('context-has-no-dead-state', `parsed only ${keys.length} context keys; the parser is broken`);
  } else {
    const consumerFiles = ['src/app', 'src/components', 'src/hooks']
      .flatMap((dir) => filesUnder(join(root, dir)));

    if (consumerFiles.length === 0) {
      fail(
        'context-has-no-dead-state',
        'found no consumer files under src/app, src/components or src/hooks; the orphan check would inspect nothing',
      );
    } else {
      // Only identifiers in parsed code count as a consumer. The old check ran a
      // bare `\bkey\b` over the raw source, so a key named only in a comment or
      // a string ("handled by tlsFingerprintChange") read as a live consumer.
      let consumerNames: Set<string> | null = null;
      try {
        const names = new Set<string>();
        for (const file of consumerFiles) {
          for (const name of await codeIdentifierNames(readFileSync(file, 'utf8'), file)) {
            names.add(name);
          }
        }
        consumerNames = names;
      } catch (error) {
        fail(
          'context-has-no-dead-state',
          `consumer sources could not be parsed (${error instanceof Error ? error.message : String(error)}), so no context key was checked`,
        );
      }

      if (consumerNames) {
        const consumed = consumerNames;
        const orphans = keys.filter(
          (key) => !CONTEXT_KEYS_WITHOUT_COMPONENT_CONSUMER.has(key) && !consumed.has(key),
        );

        if (orphans.length > 0) {
          fail(
            'context-has-no-dead-state',
            `${orphans.length} context key(s) exposed but consumed by nothing: ${orphans.join(', ')}`,
          );
        } else {
          pass(
            'context-has-no-dead-state',
            `all ${keys.length} context keys reach a consumer (identifiers in ${consumerFiles.length} files; comments and strings do not count)`,
          );
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 5b. The hands-free call's native configuration is locked and honest.
//
//     The call is a user-started microphone/media-playback foreground service,
//     never a carrier/VoIP call. Three things shipped wrong here would each be
//     invisible until a device misbehaved: a missing permission (the service
//     refused to start), a missing `audio` background mode (iOS suspended the
//     call), and a `phoneCall`/boot/sticky declaration (the app opens a
//     microphone without a visible Start, which B5 forbids). Each is a build
//     error rather than a note.
// ---------------------------------------------------------------------------
const CALL_PERMISSIONS = [
  'android.permission.RECORD_AUDIO',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_MICROPHONE',
  'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
];

const appJsonPath = join(root, 'app.json');
const appJsonText = readFileSync(appJsonPath, 'utf8');
const appJson = JSON.parse(appJsonText) as {
  expo?: {
    android?: { permissions?: string[] };
    ios?: { infoPlist?: { UIBackgroundModes?: string[] } & Record<string, unknown> };
    plugins?: (string | [string, unknown])[];
    extra?: Record<string, unknown>;
  };
};

const declaredPermissions = appJson.expo?.android?.permissions ?? [];
const missingPermissions = CALL_PERMISSIONS.filter((permission) => !declaredPermissions.includes(permission));
if (missingPermissions.length > 0) {
  fail('handsfree-permissions', `app.json is missing: ${missingPermissions.join(', ')}`);
} else {
  pass('handsfree-permissions', `${CALL_PERMISSIONS.length} call permissions declared in app.json`);
}

const backgroundModes = appJson.expo?.ios?.infoPlist?.UIBackgroundModes ?? [];
if (!backgroundModes.includes('audio')) {
  fail('handsfree-ios-background-audio', 'app.json ios.infoPlist.UIBackgroundModes does not include "audio"');
} else {
  pass('handsfree-ios-background-audio', 'ios.infoPlist.UIBackgroundModes includes "audio"');
}

const serviceManifestPath = join(
  root,
  'modules',
  'handsfree-voice',
  'android',
  'src',
  'main',
  'AndroidManifest.xml',
);
const serviceManifestExists = existsSync(serviceManifestPath);
const serviceSourcePath = join(
  root,
  'modules',
  'handsfree-voice',
  'android',
  'src',
  'main',
  'java',
  'com',
  'versutus',
  'handsfreevoice',
  'HandsfreeCallService.kt',
);
const serviceSourceExists = existsSync(serviceSourcePath);
const serviceManifest = serviceManifestExists ? readFileSync(serviceManifestPath, 'utf8') : '';
const serviceSource = serviceSourceExists ? readFileSync(serviceSourcePath, 'utf8') : '';

// Every assertion below is a "must not contain" rule, so an absent manifest or
// an absent service element satisfied all of them and reported PASS having read
// nothing. The inputs and the declaration must exist first.
const callInspectionGaps = missingInspectionInputs([
  { label: 'the handsfree Android manifest', path: serviceManifestPath, exists: serviceManifestExists },
  { label: 'HandsfreeCallService.kt', path: serviceSourcePath, exists: serviceSourceExists },
]);
if (callInspectionGaps.length === 0) {
  callInspectionGaps.push(...serviceDeclarationGaps(serviceManifest, serviceSource));
}

if (callInspectionGaps.length > 0) {
  fail('handsfree-service-inspectable', callInspectionGaps.join('; '));
} else {
  const forbidden: string[] = [];
  // Match only an actual attribute/config value naming phoneCall, not the word
  // appearing in prose - the manifest's own compliance comment ("No phoneCall
  // type...") otherwise trips this check on itself.
  if (
    /foregroundServiceType\s*[:=]\s*["'][^"']*\bphoneCall\b/.test(appJsonText) ||
    /android:foregroundServiceType\s*=\s*"[^"]*\bphoneCall\b/.test(serviceManifest)
  ) {
    forbidden.push('a phoneCall foreground-service type');
  }
  if (/BOOT_COMPLETED|RECEIVE_BOOT_COMPLETED/.test(serviceManifest)) {
    forbidden.push('a boot receiver or boot permission');
  }
  if (/android:persistent="true"/.test(serviceManifest)) {
    forbidden.push('a persistent service declaration');
  }
  if (/START_STICKY|START_REDELIVER_INTENT/.test(serviceSource)) {
    forbidden.push('a sticky service restart (the service must return START_NOT_STICKY)');
  }
  if (forbidden.length > 0) {
    fail('handsfree-no-forbidden-declarations', `the call config declares ${forbidden.join('; ')}`);
  } else {
    pass('handsfree-no-forbidden-declarations', 'no phoneCall, boot or sticky-service declaration');
  }

  const serviceProblems: string[] = [];
  if (!/HandsfreeCallService/.test(serviceManifest)) serviceProblems.push('the call service is not declared');
  if (!/android:exported="false"/.test(serviceManifest)) serviceProblems.push('the call service is not non-exported');
  if (!/android:foregroundServiceType="microphone\|mediaPlayback"/.test(serviceManifest)) {
    serviceProblems.push('the call service is not a microphone|mediaPlayback service');
  }
  if (!/android:stopWithTask="true"/.test(serviceManifest)) {
    serviceProblems.push('the call service does not stop with the task');
  }
  if (serviceProblems.length > 0) {
    fail('handsfree-service-attributes', serviceProblems.join('; '));
  } else {
    pass('handsfree-service-attributes', 'service is non-exported, microphone|mediaPlayback, stop-with-task');
  }
}

// ---------------------------------------------------------------------------
// 6. A worklet may only call functions that are themselves worklets.
//
//    `useAnimatedStyle(() => …)` is workletized by the Babel plugin, but a
//    function it calls from ANOTHER module is not — it is captured into the
//    worklet's `__closure` as an ordinary JS function, and invoking one of
//    those on the UI thread takes the whole process down. Nothing else catches
//    this: tsc is happy, lint is happy, and jest runs the helper on the JS
//    thread where it works perfectly. It shipped as a native force-close the
//    instant any chat opened on Android — the one platform whose branch
//    actually reached the call.
// ---------------------------------------------------------------------------
const WORKLET_HOOKS =
  /useAnimatedStyle|useDerivedValue|useAnimatedScrollHandler|useAnimatedReaction|useFrameCallback|runOnUI/;

async function checkWorkletCalls() {
  let babel: typeof import('@babel/core');
  try {
    babel = await import('@babel/core');
  } catch {
    fail('worklets-call-only-worklets', '@babel/core is not resolvable, so worklet bodies cannot be inspected');
    return;
  }

  // `babel-preset-expo` is a dependency of `expo`, and npm may nest it under
  // node_modules/expo/node_modules where a bare preset name no longer resolves
  // from the repo root. A failed preset lookup used to throw inside every
  // compile() call, which the loop treated as "Babel cannot read this file":
  // every worklet file was skipped and the old line still printed a pass.
  // Resolve the preset explicitly and fail loudly when it cannot be found.
  const requireFromHere = createRequire(import.meta.url);
  const preset = (() => {
    for (const base of [root, join(root, 'node_modules', 'expo')]) {
      try {
        return requireFromHere.resolve('babel-preset-expo', { paths: [base, root] });
      } catch {
        // not under this base; try the next location
      }
    }
    return null;
  })();
  if (!preset) {
    fail(
      'worklets-call-only-worklets',
      'babel-preset-expo is not resolvable from the repo or the expo package, so worklet bodies cannot be inspected',
    );
    return;
  }

  const compile = (file: string) =>
    babel.transformSync(readFileSync(file, 'utf8'), {
      filename: resolve(file),
      presets: [[preset, {}]],
      // Android is the platform whose branches reach these calls.
      caller: { name: 'metro', platform: 'android', isDev: false, supportsStaticESM: true },
      babelrc: false,
      configFile: false,
    })?.code ?? '';

  const workletized = new Map<string, boolean>();
  const isWorkletModule = (file: string) => {
    const cached = workletized.get(file);
    if (cached !== undefined) return cached;
    const value = /__workletHash/.test(compile(file));
    workletized.set(file, value);
    return value;
  };

  const importsOf = (source: string) => {
    const imports = new Map<string, string>();
    const importRe = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
    for (let im = importRe.exec(source); im; im = importRe.exec(source)) {
      for (const part of im[1].split(',')) {
        const local = part.split(' as ').pop()?.trim();
        if (local) imports.set(local, im[2]);
      }
    }
    return imports;
  };

  // Every identifier a worklet body calls that it captured from module scope
  // (`this.__closure`). Babel's worklet plugin emits the body in a `code:"..."
  // string; both the closure shape and the preset are assumptions of this
  // scan, which is why the fixture below is checked before src/ is believed.
  const workletCalls = (file: string, imports: Map<string, string>) => {
    const compiled = compile(file);
    const calls: { name: string; spec: string }[] = [];
    const initRe = /code:"((?:[^"\\]|\\.)*)"/g;
    for (let m = initRe.exec(compiled); m; m = initRe.exec(compiled)) {
      const body = m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
      const closure = /const\{([^}]*)\}=this\.__closure;/.exec(body);
      if (!closure) continue;
      for (const raw of closure[1].split(',')) {
        const name = raw.split(':')[0]?.trim();
        if (!name || !imports.has(name)) continue;
        if (!new RegExp(`\\b${name}\\s*\\(`).test(body)) continue;
        calls.push({ name, spec: imports.get(name)! });
      }
    }
    return calls;
  };

  const targetFor = (fromFile: string, spec: string) => {
    const bases = importTargetBases(fromFile, spec, root);
    if (bases.length === 0) return { kind: 'third-party' as const };
    const target = bases
      .flatMap((base) =>
        ['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'].map(
          (ext) => base + ext,
        ),
      )
      .find((candidate) => existsSync(candidate));
    return target ? { kind: 'target' as const, target } : { kind: 'unresolved' as const };
  };

  // Self-check: a real fixture file in the repo (never imported by the app)
  // holds one worklet calling one imported worklet. If the scan cannot extract
  // and resolve that call, its zero findings on src/ mean nothing.
  const fixture = join(root, 'scripts', 'fixtures', 'worklet-call-fixture.tsx');
  let extractorProof: string | null = null;
  let selfCheckProblem = '';
  try {
    const calls = workletCalls(fixture, importsOf(readFileSync(fixture, 'utf8')));
    const hit = calls.find(({ name, spec }) => {
      const resolved = targetFor(fixture, spec);
      return name === 'shiftOpacity' && resolved.kind === 'target' && isWorkletModule(resolved.target);
    });
    if (hit) extractorProof = `${hit.name}() from '${hit.spec}'`;
    else selfCheckProblem = `fixture yielded ${calls.length} cross-module call(s); expected shiftOpacity() from './worklet-call-helper'`;
  } catch (error) {
    selfCheckProblem = `fixture did not compile (${error instanceof Error ? error.message : String(error)})`;
  }
  if (!extractorProof) {
    fail('worklets-call-only-worklets', `the worklet extractor self-check failed: ${selfCheckProblem}`);
    return;
  }

  const unsafe: string[] = [];
  let inspected = 0;
  let workletFiles = 0;
  let uncompilable = 0;
  let thirdParty = 0;
  let unresolved = 0;

  for (const file of filesUnder(join(root, 'src'))) {
    const source = readFileSync(file, 'utf8');
    if (!WORKLET_HOOKS.test(source)) continue;
    workletFiles += 1;

    const imports = importsOf(source);
    if (imports.size === 0) continue;

    let calls: { name: string; spec: string }[];
    try {
      calls = workletCalls(file, imports);
    } catch {
      uncompilable += 1;
      continue; // a file Babel cannot read is tsc's problem, not this check's
    }
    for (const { name, spec } of calls) {
      inspected += 1;
      const resolved = targetFor(file, spec);
      if (resolved.kind === 'third-party') {
        thirdParty += 1;
        continue; // third-party helpers ship their own directives
      }
      if (resolved.kind === 'unresolved') {
        unresolved += 1;
        continue; // an unresolvable spec is tsc's error; counted, not silently dropped
      }
      if (!isWorkletModule(resolved.target)) {
        unsafe.push(`${file.replace(root, '.')} calls ${name}() from '${spec}', which is not a worklet`);
      }
    }
  }

  if (workletFiles === 0) {
    fail('worklets-call-only-worklets', 'found no src file using a worklet hook; the check inspected nothing');
  } else if (uncompilable === workletFiles) {
    fail(
      'worklets-call-only-worklets',
      `none of ${workletFiles} worklet file(s) could be compiled by Babel; the check inspected nothing`,
    );
  } else if (unsafe.length > 0) {
    fail('worklets-call-only-worklets', unsafe.join('; '));
  } else {
    pass(
      'worklets-call-only-worklets',
      `${inspected} cross-module worklet call(s) in ${workletFiles} worklet file(s), all workletized` +
        `; extractor self-check passed (${extractorProof})` +
        (thirdParty > 0 ? `; ${thirdParty} third-party call(s) skipped` : '') +
        (unresolved > 0 ? `; ${unresolved} call(s) could not be resolved` : '') +
        (uncompilable > 0 ? `; ${uncompilable} file(s) Babel could not read` : ''),
    );
  }
}

await checkWorkletCalls();

// ---------------------------------------------------------------------------
// 6. The local voice worker's pytest suite must exist and CI must run it with
//    Python 3.12. The worker tests use fakes only, so CI never downloads a
//    model.
// ---------------------------------------------------------------------------
if (!pkg.scripts?.['test:voice-worker']) {
  fail('voice-worker-suite', 'package.json has no `test:voice-worker` script');
} else if (!existsSync(join(root, 'gate', 'voice-worker', 'tests'))) {
  fail('voice-worker-suite', 'gate/voice-worker/tests is missing');
} else {
  pass('voice-worker-suite', 'test:voice-worker runs the worker pytest suite');
}

const ciForVoice = existsSync(ciPath) ? readFileSync(ciPath, 'utf8') : '';
if (!/npm run test:voice-worker/.test(ciForVoice)) {
  fail('voice-worker-in-ci', 'CI never runs `npm run test:voice-worker`');
} else if (!/python-version:\s*['"]?3\.12/.test(ciForVoice)) {
  fail('voice-worker-in-ci', 'CI runs the worker suite without Python 3.12');
} else {
  pass('voice-worker-in-ci', 'CI runs the worker suite on Python 3.12');
}

// ---------------------------------------------------------------------------
// 7. Personal gateway hosts must never be committed.
//
//    app.json shipped the author's own tailnet name and LAN IPs in
//    `expo.extra.gatewayHosts`. The committed default is now an empty list;
//    personal hosts come from a gitignored `gateway-hosts.local.json` that
//    `app.config.ts` merges in. A committed config naming a private address
//    (RFC 1918, Tailscale CGNAT 100.64.0.0/10, or *.ts.net) is exactly the leak
//    this check exists to stop from returning.
// ---------------------------------------------------------------------------
function isPrivateOrTailnetHost(value: string): boolean {
  const host = value.trim().toLowerCase().replace(/:\d+$/, '');
  if (!host) return false;
  if (host.endsWith('.ts.net')) return true;
  const octets = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!octets) return false;
  const a = Number(octets[1]);
  const b = Number(octets[2]);
  return (
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

const CONFIG_FILES = [
  'app.json',
  'app.config.json',
  'app.config.js',
  'app.config.ts',
  'app.config.mjs',
  'app.config.cjs',
  'app.config.mts',
  'app.config.cts',
];

/** Every literal a committed config would resolve into `gatewayHosts`. */
function committedGatewayHosts(file: string): string[] {
  const path = join(root, file);
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');

  if (file.endsWith('.json')) {
    try {
      const parsed = JSON.parse(text) as {
        expo?: { extra?: { gatewayHosts?: unknown } };
        extra?: { gatewayHosts?: unknown };
      };
      const value = parsed.expo?.extra?.gatewayHosts ?? parsed.extra?.gatewayHosts;
      return Array.isArray(value) ? value.map((host) => String(host)) : [];
    } catch {
      return []; // malformed JSON is Expo's error to report, not this check's
    }
  }

  // Dynamic configs: only flag string literals inside a gatewayHosts array.
  const hosts: string[] = [];
  for (const list of text.match(/gatewayHosts\s*[:=]\s*\[([^\]]*)\]/g) ?? []) {
    for (const match of list.matchAll(/['"`]([^'"`]+)['"`]/g)) hosts.push(match[1]);
  }
  return hosts;
}

const leakedHosts = CONFIG_FILES.flatMap((file) =>
  committedGatewayHosts(file)
    .filter(isPrivateOrTailnetHost)
    .map((host) => `${file}: ${host}`),
);
if (leakedHosts.length > 0) {
  fail(
    'no-personal-gateway-hosts',
    `committed config names private/tailnet host(s): ${leakedHosts.join('; ')}`,
  );
} else {
  pass('no-personal-gateway-hosts', 'committed config names no private or tailnet gateway host');
}

// ---------------------------------------------------------------------------
// 8. The production EAS profile must build an App Bundle and a submit that
//    cannot roll a build straight to production.
//
//    Play open testing ships the AAB: `build.production.android.buildType` must
//    be `app-bundle`. And `submit.production` must not default a later
//    `eas submit` to the production track — that would publish a build to real
//    users the first time someone ships. Pinning track `internal` and
//    releaseStatus `draft` makes a Play submission a staging upload that a
//    human promotes deliberately.
// ---------------------------------------------------------------------------
type EasJson = {
  cli?: { appVersionSource?: string };
  build?: Record<string, { android?: { buildType?: string } }>;
  submit?: Record<string, { android?: { track?: string; releaseStatus?: string } }>;
};

let eas: EasJson | undefined;
const easPath = join(root, 'eas.json');
if (!existsSync(easPath)) {
  fail('eas-production-play-guard', 'eas.json is missing');
} else {
  try {
    eas = JSON.parse(readFileSync(easPath, 'utf8')) as EasJson;
  } catch {
    fail('eas-production-play-guard', 'eas.json is not valid JSON');
  }
}

if (eas) {
  const prodBuildType = eas.build?.production?.android?.buildType;
  if (prodBuildType === 'app-bundle') {
    pass('eas-production-build-type', 'build.production builds an Android App Bundle');
  } else {
    fail(
      'eas-production-build-type',
      `build.production.android.buildType is ${JSON.stringify(prodBuildType)}, not "app-bundle"`,
    );
  }

  const prodTrack = eas.submit?.production?.android?.track;
  if (prodTrack === 'internal') {
    pass('eas-submit-play-track', 'submit.production uploads to the internal track, never production');
  } else {
    fail(
      'eas-submit-play-track',
      `submit.production.android.track is ${JSON.stringify(prodTrack)}, not "internal" — a production track would roll a submit straight out`,
    );
  }

  const prodReleaseStatus = eas.submit?.production?.android?.releaseStatus;
  if (prodReleaseStatus === 'draft') {
    pass('eas-submit-release-status', 'submit.production leaves the upload as a draft for deliberate promotion');
  } else {
    fail(
      'eas-submit-release-status',
      `submit.production.android.releaseStatus is ${JSON.stringify(prodReleaseStatus)}, not "draft"`,
    );
  }
}

// ---------------------------------------------------------------------------
// 9. The Play open-testing path must be written down, and the runbook must agree
//    with eas.json.
//
//    The three checks above prove the profile is safe today; none of them says
//    what the profile is FOR, so the release path lived in operators' heads. The
//    runbook (`docs/release/android-production-build.md`) is now the written path
//    and it declares the same facts in a table this check parses. If eas.json
//    changes and the doc does not (or the doc describes a path eas.json does not
//    implement), the release plan is fiction - which is how a submission lands on
//    the wrong track. Both files must move together.
// ---------------------------------------------------------------------------
const RELEASE_RUNBOOK = join(root, 'docs', 'release', 'android-production-build.md');

/** The facts the runbook must state, and where each lives in eas.json. */
const RELEASE_CLAIMS: { key: string; read: (json: EasJson) => unknown }[] = [
  { key: 'build.production.android.buildType', read: (json) => json.build?.production?.android?.buildType },
  { key: 'submit.production.android.track', read: (json) => json.submit?.production?.android?.track },
  { key: 'submit.production.android.releaseStatus', read: (json) => json.submit?.production?.android?.releaseStatus },
  { key: 'cli.appVersionSource', read: (json) => json.cli?.appVersionSource },
];

/**
 * Rows of the runbook's machine-checked table, written as
 * "| config.path | value | why |". Only a first cell that looks like a config
 * path counts, so ordinary prose tables in the runbook are ignored.
 */
function documentedClaims(doc: string): Map<string, string> {
  const claims = new Map<string, string>();
  for (const line of doc.split('\n')) {
    const cells = line.split('|').map((cell) => cell.trim().replace(/`/g, ''));
    if (cells.length < 4) continue;
    const key = cells[1] ?? '';
    const value = cells[2] ?? '';
    if (!/^[A-Za-z][\w]*(\.[\w]+)+$/.test(key) || !value) continue;
    claims.set(key, value);
  }
  return claims;
}

if (!existsSync(RELEASE_RUNBOOK)) {
  fail(
    'release-path-documented',
    'docs/release/android-production-build.md is missing; the Play open-testing path is tribal knowledge',
  );
} else if (!eas) {
  fail('release-path-documented', 'eas.json did not parse, so the runbook cannot be checked against it');
} else {
  const runbook = readFileSync(RELEASE_RUNBOOK, 'utf8');
  const claims = documentedClaims(runbook);
  const problems: string[] = [];

  for (const claim of RELEASE_CLAIMS) {
    const actual = claim.read(eas);
    const documented = claims.get(claim.key);
    if (documented === undefined) {
      problems.push(`the runbook does not state \`${claim.key}\` = ${JSON.stringify(actual)}`);
    } else if (documented !== String(actual)) {
      problems.push(
        `the runbook says \`${claim.key}\` = ${JSON.stringify(documented)} but eas.json has ${JSON.stringify(actual)}`,
      );
    }
  }

  // The table alone is not a runbook: it must still name the commands, the
  // version source and the human promotion step in prose.
  if (!/version source/i.test(runbook)) problems.push('the runbook does not name the version source');
  if (!/promot/i.test(runbook) || !/open testing/i.test(runbook) || !/play console/i.test(runbook)) {
    problems.push('the runbook does not name the promotion step (Play Console → open testing)');
  }
  if (!/eas build --platform android --profile production/.test(runbook)) {
    problems.push('the runbook does not name the production build command');
  }
  if (!/eas submit --platform android --profile production/.test(runbook)) {
    problems.push('the runbook does not name the submission command');
  }

  if (problems.length > 0) {
    fail('release-path-documented', problems.join('; '));
  } else {
    pass(
      'release-path-documented',
      `${RELEASE_CLAIMS.length} documented claims match eas.json; version source and promotion step named`,
    );
  }
}

// ---------------------------------------------------------------------------
// 10. The iOS ATS exemption must not be wider than the app's cleartext policy.
//
//     The discovery plugin used to write `NSAllowsArbitraryLoads: true`, which
//     exempts every host in the app from ATS and so silently outranks
//     `isTrustedCleartextHost` for anything that does not route through it (a
//     WebView, a future fetch, a redirect). The plist now names only the one
//     hostname suffix the policy itself trusts (`.ts.net`), while
//     NSAllowsLocalNetworking keeps `.local`/unqualified names working and ATS
//     leaves IP-literal connections alone. This runs the plugin the way Expo
//     does and fails on the blanket flag, on any exception domain past the
//     tailnet suffix, and on an exception that changes TLS policy rather than
//     plain HTTP.
// ---------------------------------------------------------------------------
type InfoPlist = Record<string, unknown>;
type InfoPlistMod = (input: {
  modRequest: {
    platform: string;
    modName: string;
    introspect: boolean;
    nextMod: (value: unknown) => unknown;
  };
  modResults: InfoPlist;
}) => Promise<{ modResults?: InfoPlist }>;

const DISCOVERY_PLUGIN = './plugins/with-openclaw-discovery.js';
const ATS_TAILNET_DOMAIN = 'ts.net';
const ATS_EXCEPTION_SETTINGS = new Set([
  'NSExceptionAllowsInsecureHTTPLoads',
  'NSIncludesSubdomains',
]);
const ATS_BLANKET_FLAGS = [
  'NSAllowsArbitraryLoads',
  'NSAllowsArbitraryLoadsInWebContent',
  'NSAllowsArbitraryLoadsForMedia',
];

async function checkIosAtsScope() {
  const problems: string[] = [];

  const wired = (appJson.expo?.plugins ?? []).some(
    (entry) => (Array.isArray(entry) ? entry[0] : entry) === DISCOVERY_PLUGIN,
  );
  if (!wired) {
    problems.push(`app.json does not run ${DISCOVERY_PLUGIN}, so the inspected plist is not the one a build ships`);
  }

  let plist: InfoPlist | undefined;
  try {
    const plugin = requireFromHere(join(root, 'plugins', 'with-openclaw-discovery.js')) as (
      config: Record<string, unknown>,
    ) => { mods?: { ios?: { infoPlist?: InfoPlistMod } } };
    const mod = plugin({
      mods: {},
      ios: { ...(appJson.expo?.ios ?? {}) },
      extra: appJson.expo?.extra ?? {},
    }).mods?.ios?.infoPlist;
    if (!mod) throw new Error('the plugin registered no ios.infoPlist mod');
    const finished = await mod({
      modRequest: {
        platform: 'ios',
        modName: 'infoPlist',
        introspect: true,
        nextMod: (value: unknown) => value,
      },
      modResults: { ...(appJson.expo?.ios?.infoPlist ?? {}) },
    });
    plist = finished.modResults;
  } catch (error) {
    problems.push(`plugins/with-openclaw-discovery.js could not be run: ${String(error)}`);
  }

  if (!plist) {
    if (problems.length === 0) problems.push('the plugin produced no Info.plist results');
  } else {
    const ats = plist.NSAppTransportSecurity;
    if (!ats || typeof ats !== 'object' || Array.isArray(ats)) {
      problems.push('the generated plist has no NSAppTransportSecurity dictionary');
    } else {
      const dictionary = ats as Record<string, unknown>;

      for (const flag of ATS_BLANKET_FLAGS) {
        if (dictionary[flag] !== undefined) {
          problems.push(
            `NSAppTransportSecurity.${flag} is ${JSON.stringify(dictionary[flag])}; a blanket exemption must be absent`,
          );
        }
      }
      for (const key of Object.keys(dictionary)) {
        if (ATS_BLANKET_FLAGS.includes(key)) continue;
        if (key !== 'NSAllowsLocalNetworking' && key !== 'NSExceptionDomains') {
          problems.push(`NSAppTransportSecurity.${key} is outside the scoped exemption`);
        }
      }
      if (dictionary.NSAllowsLocalNetworking !== true) {
        problems.push('NSAllowsLocalNetworking is not true, so .local and unqualified Gate names stay ATS-blocked');
      }

      const domains = dictionary.NSExceptionDomains;
      if (!domains || typeof domains !== 'object' || Array.isArray(domains)) {
        problems.push(`NSExceptionDomains is missing, so the tailnet (${ATS_TAILNET_DOMAIN}) Gate host stays ATS-blocked`);
      } else {
        const exceptions = domains as Record<string, unknown>;
        for (const domain of Object.keys(exceptions)) {
          if (domain !== ATS_TAILNET_DOMAIN) {
            problems.push(
              `NSExceptionDomains.${domain} widens the exemption past local networking and the ${ATS_TAILNET_DOMAIN} suffix`,
            );
          }
        }
        const tailnet = exceptions[ATS_TAILNET_DOMAIN];
        if (!tailnet || typeof tailnet !== 'object' || Array.isArray(tailnet)) {
          problems.push(`NSExceptionDomains.${ATS_TAILNET_DOMAIN} is missing`);
        } else {
          const settings = tailnet as Record<string, unknown>;
          if (settings.NSExceptionAllowsInsecureHTTPLoads !== true) {
            problems.push(
              `NSExceptionDomains.${ATS_TAILNET_DOMAIN}.NSExceptionAllowsInsecureHTTPLoads is not true, so plain HTTP to a tailnet host stays blocked`,
            );
          }
          if (settings.NSIncludesSubdomains !== true) {
            problems.push(
              `NSExceptionDomains.${ATS_TAILNET_DOMAIN}.NSIncludesSubdomains is not true, so a MagicDNS name under the suffix is not covered`,
            );
          }
          for (const key of Object.keys(settings)) {
            if (!ATS_EXCEPTION_SETTINGS.has(key)) {
              problems.push(`NSExceptionDomains.${ATS_TAILNET_DOMAIN}.${key} changes TLS policy, not just plain HTTP`);
            }
          }
        }
      }
    }
  }

  // The plist's scope is only "not wider than the policy" while the policy
  // still trusts that suffix by name. If `isTrustedCleartextHost` drops its
  // `*.ts.net` rule, the plist entry becomes the broader surface and must go.
  const policyPath = join(root, 'src', 'lib', 'gateway', 'security.ts');
  const policy = existsSync(policyPath) ? readFileSync(policyPath, 'utf8') : '';
  if (
    !/export function isTrustedCleartextHost/.test(policy) ||
    !/TS_NET_SUFFIX\s*=\s*'\.ts\.net'/.test(policy)
  ) {
    problems.push(
      'the plist exempts ts.net but src/lib/gateway/security.ts no longer trusts *.ts.net by that suffix, so the plist is wider than the policy',
    );
  }

  if (problems.length > 0) {
    fail('ios-ats-scoped-exemption', problems.join('; '));
  } else {
    pass(
      'ios-ats-scoped-exemption',
      'no blanket ATS flag; local networking plus the ts.net suffix, matching isTrustedCleartextHost',
    );
  }
}

await checkIosAtsScope();

console.log('');
if (failures.length > 0) {
  console.error(`verify-config: ${failures.length} check(s) failed`);
  process.exit(1);
}
console.log('verify-config: all checks passed');
