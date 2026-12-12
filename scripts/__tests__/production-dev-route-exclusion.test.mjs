// Pin for VS-212: the `/dev` preview lab must not reach a production bundle.
//
// The lab is a development affordance — the visual baseline screens at
// `/dev/preview`, the call banner states at `/dev/call`, and the mock chat /
// 40 `sess_preview_*` fixture sessions behind them. Hiding it at runtime (a
// redirect from the dev layout, a `__DEV__`-guarded `Stack.Screen`) was not
// enough: the route modules and every fixture string still shipped in the
// Play Store JavaScript.
//
// The exclusion is a Metro `resolver.blockList` entry in ../../metro.config.js
// (production only). Metro builds Expo Router's `require.context()` route tree
// from its file map, and blocked paths never enter that map — so this file
// proves the mechanism, not a runtime guard: production excludes the dev route
// directory, development leaves it exactly as it was, and nothing outside the
// dev route reaches the preview fixtures, so removing the route removes them
// from the graph too.
//
// The artifact itself is proved by `npx expo export --platform android`: the
// Android bundle must contain neither `sess_preview_` nor a `dev/preview`
// route. These tests run before that export under `npm run test:gate`, so the
// artifact check below runs only when an export already exists (re-run the
// suite after exporting, or grep the bundle) — the config tests are what run
// before the first export.
//
// Lives under scripts/__tests__ (not gate/__tests__) because it pins app
// bundling configuration; it runs through the same `npm run test:gate` node
// --test leg.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const METRO_CONFIG = join(ROOT, 'metro.config.js');
const DEV_ROUTE_DIR = join(ROOT, 'src', 'app', 'dev');

const MARKER = '__METRO_BLOCK_LIST__';

/**
 * Load the real metro.config.js in a child process with a chosen NODE_ENV and
 * return its `resolver.blockList` as plain `{ source, flags }` records.
 *
 * A child is used rather than an in-process require because the config reads
 * NODE_ENV at load time and both Expo and Metro cache config work per process:
 * asking twice in one process would not prove that the environment switch
 * works for a real build. Each environment is loaded once and reused.
 */
function loadBlockList(nodeEnv) {
  const script = [
    `const config = require(${JSON.stringify(METRO_CONFIG)});`,
    'const list = config.resolver.blockList;',
    'const patterns = (Array.isArray(list) ? list : list ? [list] : []).map((pattern) => ({',
    '  source: pattern.source,',
    '  flags: pattern.flags,',
    '}));',
    `console.log(${JSON.stringify(MARKER)} + JSON.stringify(patterns));`,
  ].join('\n');

  const env = { ...process.env };
  if (nodeEnv === undefined) delete env.NODE_ENV;
  else env.NODE_ENV = nodeEnv;

  const output = execFileSync(process.execPath, ['-e', script], {
    cwd: ROOT,
    encoding: 'utf8',
    env,
    timeout: 60_000,
  });
  const line = output
    .split(/\r?\n/)
    .find((entry) => entry.startsWith(MARKER));
  assert.ok(line, `metro.config.js printed no block list; output was:\n${output}`);
  return JSON.parse(line.slice(MARKER.length));
}

function isBlocked(patterns, filePath) {
  return patterns.some(({ source, flags }) => new RegExp(source, flags).test(filePath));
}

const blockListCache = new Map();

/** The block list for one environment, loaded from the real config once. */
function blockListFor(nodeEnv) {
  const key = nodeEnv ?? '(unset)';
  if (!blockListCache.has(key)) blockListCache.set(key, loadBlockList(nodeEnv));
  return blockListCache.get(key);
}

/** Every route module Metro's file map would offer Expo Router under /dev. */
function devRouteFiles() {
  return readdirSync(DEV_ROUTE_DIR)
    .filter((name) => /\.(ts|tsx|js|jsx)$/.test(name))
    .sort();
}

/** Absolute and relative path shapes metro-file-map tests, on either OS. */
function pathShapes(filePath) {
  const absolute = join(ROOT, filePath);
  return {
    absolute,
    posix: relative(ROOT, absolute).split(/[\\/]/).join('/'),
    windows: relative(ROOT, absolute).split(/[\\/]/).join('\\'),
  };
}

function walkSources(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      files.push(...walkSources(full));
    } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

/** Android bundles from an `npx expo export --platform android`, if one exists. */
function androidBundles() {
  const jsRoot = join(ROOT, 'dist', '_expo', 'static', 'js');
  if (!existsSync(jsRoot)) return [];
  const found = [];
  for (const file of walkAllFiles(jsRoot)) {
    if (!/\.(js|hbc)$/.test(file)) continue;
    if (/android/i.test(relative(jsRoot, file))) found.push(file);
  }
  return found;
}

function walkAllFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkAllFiles(full));
    else files.push(full);
  }
  return files;
}

test('production export drops every dev route file from Metro\'s file map', () => {
  const patterns = blockListFor('production');
  const files = devRouteFiles();

  // The lab this pin is about, plus whatever else the dev group grows.
  assert.ok(files.includes('preview.tsx'), 'the preview route is missing');
  assert.ok(files.includes('_layout.tsx'), 'the dev route layout is missing');
  assert.ok(files.includes('call.tsx'), 'the call lab route is missing');

  // The directory itself stops the file-map crawl before it descends.
  const dirShapes = pathShapes('src/app/dev');
  for (const [shape, value] of Object.entries(dirShapes)) {
    assert.ok(isBlocked(patterns, value), `production does not block the dev route dir (${shape}: ${value})`);
  }

  for (const name of files) {
    for (const [shape, value] of Object.entries(pathShapes(`src/app/dev/${name}`))) {
      assert.ok(
        isBlocked(patterns, value),
        `production does not block ${name} (${shape}: ${value})`,
      );
    }
  }
});

test('production export is fail-closed: an unset NODE_ENV still excludes the lab', () => {
  const patterns = blockListFor(undefined);
  const { absolute, posix } = pathShapes('src/app/dev/preview.tsx');
  assert.ok(isBlocked(patterns, absolute));
  assert.ok(isBlocked(patterns, posix));
});

test('production export keeps the rest of the app and Expo\'s own exclusions', () => {
  const patterns = blockListFor('production');

  // A missing flag must not have become "block everything under src/app".
  for (const file of [
    'src/app/_layout.tsx',
    'src/app/(tabs)/index.tsx',
    'src/app/(tabs)/chat.tsx',
    'src/app/gateway/diagnostics.tsx',
    // Boundary neighbours of the dev directory name, not members of it.
    'src/app/device.tsx',
    'src/app/dev-preview.tsx',
  ]) {
    for (const [shape, value] of Object.entries(pathShapes(file))) {
      assert.equal(
        isBlocked(patterns, value),
        false,
        `${file} must stay bundled (${shape}: ${value})`,
      );
    }
  }

  // Appending to blockList must not have replaced Expo's defaults.
  assert.ok(
    isBlocked(patterns, join(ROOT, '.expo', 'types')),
    'the default .expo/types exclusion was dropped',
  );

  // Metro combines blockList patterns into one RegExp and refuses mixed flags.
  const flags = new Set(patterns.map(({ flags: patternFlags }) => patternFlags));
  assert.equal(flags.size, 1, `blockList flags differ: ${[...flags].join(', ')}`);
});

test('a development build keeps the preview lab in the module graph', () => {
  const patterns = blockListFor('development');
  const files = devRouteFiles();
  assert.ok(files.includes('preview.tsx'), 'the preview route is missing');

  assert.equal(
    isBlocked(patterns, pathShapes('src/app/dev').absolute),
    false,
    'development must not exclude the dev route directory',
  );
  for (const name of files) {
    for (const [shape, value] of Object.entries(pathShapes(`src/app/dev/${name}`))) {
      assert.equal(
        isBlocked(patterns, value),
        false,
        `development must keep ${name} (${shape}: ${value})`,
      );
    }
  }

  // Availability is not just "the file exists": the dev layout registers it
  // (so /dev/preview is a route a developer can open) and still redirects away
  // outside __DEV__, which stays the runtime guard for research builds.
  const layout = readFileSync(join(DEV_ROUTE_DIR, '_layout.tsx'), 'utf8');
  assert.match(layout, /if \(!__DEV__\)/);
  assert.match(layout, /<Stack\.Screen name="preview"/);
});

test('the preview fixtures are reachable only through the dev route', () => {
  const previewSource = readFileSync(join(DEV_ROUTE_DIR, 'preview.tsx'), 'utf8');
  assert.match(previewSource, /sess_preview_\$\{index\}/);

  // Blocking the route removes its dependencies from the graph only if nothing
  // else imports them. A fixture string or preview-module import escaping
  // src/app/dev would keep the data in the bundle despite the blockList.
  const sources = walkSources(join(ROOT, 'src'));
  const devRoutePrefix = DEV_ROUTE_DIR + sep;
  const fixtureOwners = [];
  const previewImporters = [];

  for (const file of sources) {
    const source = readFileSync(file, 'utf8');
    if (source.includes('sess_preview_')) fixtureOwners.push(file);
    if (file.startsWith(devRoutePrefix)) continue;
    if (
      source.includes('lib/dev/preview-scenarios') ||
      source.includes('components/dev/preview-scenario-chip')
    ) {
      previewImporters.push(file);
    }
  }

  assert.deepEqual(
    fixtureOwners.map((file) => relative(ROOT, file)),
    [join('src', 'app', 'dev', 'preview.tsx')],
    'sess_preview_ fixture ids leaked outside the dev preview route',
  );
  assert.deepEqual(
    previewImporters.map((file) => relative(ROOT, file)),
    [],
    'the preview fixtures are imported outside src/app/dev, so blocking the route cannot remove them',
  );
  assert.ok(existsSync(join(ROOT, 'src', 'lib', 'dev', 'preview-scenarios.ts')));
  assert.ok(existsSync(join(ROOT, 'src', 'components', 'dev', 'preview-scenario-chip.tsx')));
});

test('an exported Android bundle carries neither the dev preview route nor its fixtures', () => {
  const bundles = androidBundles();
  if (bundles.length === 0) {
    // `test:gate` runs before the acceptance export on a clean tree. When this
    // suite is re-run after `npx expo export --platform android`, this is the
    // proof that the exclusion reached the artifact, not just the config.
    // The merge gate also runs this suite once after its Android export, so a
    // missing artifact is a normal pre-export phase, not a skipped test.
    return;
  }

  for (const bundle of bundles) {
    const name = relative(ROOT, bundle);
    const contents = readFileSync(bundle).toString('utf8');
    assert.ok(!contents.includes('sess_preview_'), `${name} contains a preview fixture session id`);
    assert.ok(!contents.includes('dev/preview'), `${name} contains the dev preview route`);
    assert.ok(!contents.includes('Visual baseline lab'), `${name} contains the preview lab screen`);
  }
});
