#!/usr/bin/env node

import { mkdir, writeFile, access } from 'node:fs/promises';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PairingStore } from './core/pairing.mjs';
import { DeviceTokenStore } from './core/device-tokens.mjs';
import { clampGrant } from './core/device-scopes.mjs';
import { validateId, buildInstanceConfigTemplate, getKindTemplate, describeStartFailure, resolveStartPort, resolveStartHost, isLoopbackHost, startFailureExitCode, classifyBindHost, plaintextBindError, resolvePlaintextAck } from './core/cli-helpers.mjs';
import { resolveGateHome } from './core/paths.mjs';
import { ProviderStore } from './core/providers/store.mjs';
import { migrateLegacyProviders } from './core/providers/migrate-v1.mjs';
import { CliEnvironmentStore } from './core/cli-environments/store.mjs';
import { CliAdapterRegistry } from './core/cli-environments/adapter-registry.mjs';
import { TASK_NAME, buildTaskDefinition, taskRunArgs, writeTaskFile } from './core/service/windows-task.mjs';
import { runLaunchdService, serviceBackendFor, unsupportedServiceMessage } from './core/service/launchd-agent.mjs';
import { acquireInstanceLock } from './core/service/instance-lock.mjs';
import { bootstrapTokenLine, RotatingLog } from './core/service/rotating-log.mjs';
import { Supervisor } from './core/service/supervisor.mjs';
import { installProcessGuards } from './core/process-guards.mjs';
import { doctor } from './core/service/doctor.mjs';
import { diagnoseBotGroupStore, diagnoseEnvironmentRecords, probeLocalGate } from './core/service/diagnostics.mjs';
import { CredentialVault } from './core/credentials/vault.mjs';
import { checkCredentialBackend } from './core/credentials/platform-backend.mjs';
import { fetchVoiceTtsInt8, installVoice, uvRunner, voiceDoctor, voicePaths, voiceStatus } from './core/voice/runtime.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Load a kind module by id, or null if it doesn't exist / fails to import.
 */
async function loadKindModule(kindId) {
  const modulePath = join(__dirname, 'core', 'capabilities', kindId, 'kind.mjs');
  try {
    const module = await import(pathToFileURL(modulePath).href);
    return module.default ?? null;
  } catch (err) {
    console.error(`(kind "${kindId}" failed to load: ${err.message})`);
    return null;
  }
}

/**
 * Handle 'add' command: scaffold a new capability instance of an existing kind
 */
async function handleAdd(args) {
  const id = args[0];
  const kindIndex = args.indexOf('--kind');

  if (!id) {
    console.error('Error: instance id is required');
    console.error('Usage: node gate/cli.mjs add <id> --kind <kind-id>');
    process.exit(1);
  }

  if (kindIndex === -1) {
    console.error('Error: --kind flag is required');
    console.error('Usage: node gate/cli.mjs add <id> --kind <kind-id>');
    process.exit(1);
  }

  const kindId = args[kindIndex + 1];

  if (!validateId(id)) {
    console.error(`Error: instance id must be lowercase alphanumeric with hyphens, got "${id}"`);
    process.exit(1);
  }

  if (!validateId(kindId)) {
    console.error(`Error: kind id must be lowercase alphanumeric with hyphens, got "${kindId}"`);
    process.exit(1);
  }

  const kindModule = await loadKindModule(kindId);
  if (!kindModule) {
    console.error(`Error: kind "${kindId}" not found at gate/core/capabilities/${kindId}/kind.mjs`);
    console.error(`Run "node gate/cli.mjs add-kind ${kindId} --label \\"<label>\\" --family <family>" first, or check the kind id.`);
    process.exit(1);
  }

  const label = id.charAt(0).toUpperCase() + id.slice(1);

  if (kindId === 'provider') {
    const gateHome = resolveGateHome();
    const store = new ProviderStore(gateHome);
    if (await store.get(id)) {
      console.error(`Error: provider "${id}" already exists in Gate home`);
      process.exit(1);
    }
    try {
      await store.put({
        schemaVersion: 2,
        kind: 'provider',
        id,
        label,
        providerType: 'openai',
        enabled: true,
        registration: {
          mode: 'api_key',
          protocol: 'openai_chat',
          baseUrl: 'https://api.openai.com/v1',
          credentialRef: `provider/${id}/api-key`,
        },
        catalogPolicy: { ttlSeconds: 300, allowLastKnownGood: true },
        requestPolicy: { timeoutMs: 120000 },
      }, {
        catalog: { source: 'legacy_bootstrap', state: 'stale', generation: 0, models: [] },
      });
      console.log(`Created provider "${id}" in ${gateHome}`);
    } catch (err) {
      console.error(`Error creating provider: ${err.message}`);
      process.exit(1);
    }
    return;
  }

  const registryDir = join(__dirname, 'registry');
  const instanceFile = join(registryDir, `${id}.json`);

  // Check if instance already exists
  try {
    await access(instanceFile);
    console.error(`Error: instance "${id}" already exists at ${instanceFile}`);
    process.exit(1);
  } catch {
    // Instance does not exist, which is what we want
  }

  const config = buildInstanceConfigTemplate(kindModule.configFields);
  const template = JSON.stringify({ kind: kindId, label, config }, null, 2) + '\n';

  // Create registry instance file
  try {
    await mkdir(registryDir, { recursive: true });
    await writeFile(instanceFile, template, 'utf-8');
    console.log(`Created instance "${id}" at ${instanceFile}`);
  } catch (err) {
    console.error(`Error creating instance: ${err.message}`);
    process.exit(1);
  }
}

async function handleAddEnvironment(args) {
  const id = args[0];
  const adapterIndex = args.indexOf('--adapter');
  const pathIndex = args.indexOf('--path');
  const rootIndex = args.indexOf('--root');

  if (!id || adapterIndex === -1 || pathIndex === -1) {
    console.error('Usage: node gate/cli.mjs add-environment <id> --adapter <adapter-id> --path <executable> [--root <workspace>]');
    process.exit(1);
  }

  if (!validateId(id)) {
    console.error(`Error: environment id must be lowercase alphanumeric with hyphens, got "${id}"`);
    process.exit(1);
  }

  const adapterId = args[adapterIndex + 1];
  const executablePath = args[pathIndex + 1];
  const workspaceRoot = rootIndex === -1 ? process.cwd() : args[rootIndex + 1];
  const registry = new CliAdapterRegistry();
  let adapter;
  try {
    adapter = registry.get(adapterId);
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  const probe = await adapter.probe(executablePath);
  if (probe.state === 'not_installed') {
    console.error(`Error: executable not found at ${executablePath}`);
    process.exit(1);
  }
  if (probe.state === 'incompatible') {
    console.error(`Error: ${probe.message ?? 'incompatible CLI version'}`);
    process.exit(1);
  }

  const gateHome = resolveGateHome();
  const store = new CliEnvironmentStore(gateHome);
  if (await store.get(id)) {
    console.error(`Error: environment "${id}" already exists in Gate home`);
    process.exit(1);
  }

  const label = id.charAt(0).toUpperCase() + id.slice(1);
  await store.put({
    schemaVersion: 1,
    kind: 'cli-environment',
    id,
    label,
    adapterId,
    executable: { path: executablePath },
    protocolPreference: Object.keys(adapter.protocolVersions),
    versionPolicy: { supported: adapter.supportedCliVersions, adapterRevision: adapter.adapterRevision },
    providerRefs: [],
    workspacePolicy: {
      roots: [workspaceRoot],
      defaultRoot: workspaceRoot,
      defaultSandbox: 'read_only',
      allowAdditionalRoots: false,
    },
    lifecycle: {
      startup: 'on_demand',
      idleTimeoutSeconds: 300,
      maxConcurrentRuns: 1,
    },
    enabled: true,
  });

  console.log(`Created CLI environment "${id}" in ${gateHome}`);
  console.log(`adapter=${adapterId} version=${probe.cliVersion ?? 'unknown'} protocol=${probe.protocol ?? 'unknown'} state=${probe.state}`);
}

/**
 * Handle 'remove-environment' command: delete a CLI environment record from
 * Gate home — the headless counterpart of the phone's Remove, and the recovery
 * path when a record is too corrupt for the app or doctor to read at all.
 */
async function handleRemoveEnvironment(args) {
  const id = args[0];

  if (!id) {
    console.error('Error: environment id is required');
    console.error('Usage: node gate/cli.mjs remove-environment <id>');
    process.exit(1);
  }

  if (!validateId(id)) {
    console.error(`Error: environment id must be lowercase alphanumeric with hyphens, got "${id}"`);
    process.exit(1);
  }

  const gateHome = resolveGateHome();
  const store = new CliEnvironmentStore(gateHome);
  const file = join(store.dir, `${id}.json`);

  // Presence by filename, not by parse: a corrupt record — the incident this
  // command exists for — makes store.get() return null exactly like an absent
  // one, and that record is precisely the one that must stay removable.
  try {
    await access(file);
  } catch {
    console.error(`Error: no environment "${id}" found in ${store.dir}`);
    console.error('Run "node gate/cli.mjs doctor" to see what is registered.');
    process.exit(1);
  }

  await store.delete(id);

  console.log(`Removed CLI environment "${id}" (${file})`);
  // Records are read from disk on every request, so a running Gate stops
  // listing the environment immediately. What a disk delete cannot reach: a
  // task already in flight keeps its process tree until it finishes or is
  // cancelled from Recent runs.
  console.log('The change takes effect immediately — no Gate restart needed.');
  console.log('If a task was still running on it, cancel it from Recent runs.');
}

/**
 * Handle 'add-kind' command: scaffold a new capability kind module
 */
async function handleAddKind(args) {
  const kindId = args[0];
  const labelIndex = args.indexOf('--label');
  const familyIndex = args.indexOf('--family');

  if (!kindId) {
    console.error('Error: kind id is required');
    console.error('Usage: node gate/cli.mjs add-kind <kind-id> --label "<label>" --family <family>');
    process.exit(1);
  }

  if (labelIndex === -1 || familyIndex === -1) {
    console.error('Error: --label and --family flags are required');
    console.error('Usage: node gate/cli.mjs add-kind <kind-id> --label "<label>" --family <family>');
    process.exit(1);
  }

  const label = args[labelIndex + 1];
  const family = args[familyIndex + 1];

  if (!validateId(kindId)) {
    console.error(`Error: kind id must be lowercase alphanumeric with hyphens, got "${kindId}"`);
    process.exit(1);
  }

  if (!label) {
    console.error('Error: --label must be a non-empty string');
    process.exit(1);
  }

  if (!family) {
    console.error('Error: --family must be a non-empty string');
    process.exit(1);
  }

  const kindDir = join(__dirname, 'core', 'capabilities', kindId);
  const kindFile = join(kindDir, 'kind.mjs');

  // Check if kind already exists
  try {
    await access(kindFile);
    console.error(`Error: kind "${kindId}" already exists at ${kindFile}`);
    process.exit(1);
  } catch {
    // Kind does not exist, which is what we want
  }

  try {
    await mkdir(kindDir, { recursive: true });
    const template = getKindTemplate(kindId, label, family);
    await writeFile(kindFile, template, 'utf-8');
    console.log(`Created kind "${kindId}" at ${kindFile}`);
  } catch (err) {
    console.error(`Error creating kind: ${err.message}`);
    process.exit(1);
  }
}

/**
 * Handle 'start' command: start the Gate server
 */
async function handleStart(args = []) {
  const gateName = process.env.GATE_NAME || 'Versutus Gate';

  // Web demo target: let named browser origins call this Gate cross-origin
  // (the app in a phone browser sits on Metro's port, not this one). Off by
  // default — see docs/commercial/pilot-runbook-v1.md §0.
  const flagIndex = args.indexOf('--allow-origin');
  if (flagIndex !== -1) {
    const origins = String(args[flagIndex + 1] ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    if (origins.length === 0 || origins.some((entry) => !/^https?:\/\//i.test(entry))) {
      console.error('Error: --allow-origin expects http(s)://host:port origins, comma-separated');
      process.exit(1);
    }
    process.env.VERSUTUS_GATE_ALLOW_ORIGIN = origins.join(',');
    console.log(`Web CORS: browser calls allowed from ${origins.join(', ')}`);
  }

  // Named port: a demo/sandbox Gate can run beside the production one instead
  // of fighting over 8760. Flag wins over VERSUTUS_GATE_PORT, default 8760.
  const portResolution = resolveStartPort(args);
  if (portResolution.error) {
    console.error(`Error: ${portResolution.error}`);
    process.exit(1);
  }
  const port = portResolution.port;
  const hostResolution = resolveStartHost(args);
  if (hostResolution.error) {
    console.error(`Error: ${hostResolution.error}`);
    process.exit(1);
  }
  const host = hostResolution.host;

  // Preflight: gate/package.json declares no dependencies of its own, so `ws`
  // (the voice media socket) resolves out of the repo root's node_modules, and
  // the server graph that imports it is loaded below rather than at the top of
  // this file — a load-time failure happens before any of this file's code
  // runs, so nothing here could report it. Without that install the Gate died
  // with a raw ERR_MODULE_NOT_FOUND stack; 78 (EX_CONFIG) says it is a setup
  // problem and names the command to run, and leaves 75 to mean only the
  // port/lock conflict it already means.
  try {
    await import('ws');
  } catch {
    console.error("Error starting gate: the Gate needs the repo's dependencies: run `npm install` in the repository root");
    process.exit(78);
  }

  // Refused before the lock and the port, but after the dependency check so a
  // Gate that cannot start at all still reports that first.
  if (classifyBindHost(host) === 'plaintext' && !resolvePlaintextAck(args, process.env)) {
    console.error(`Error: ${plaintextBindError(host)}`);
    process.exit(1);
  }

  console.log(`Starting ${gateName}...`);
  const gateHome = resolveGateHome();
  let lock;
  try {
    lock = await acquireInstanceLock(gateHome);
  } catch (err) {
    console.error(describeStartFailure(err, port));
    process.exit(startFailureExitCode(err));
  }
  // 'exit' handlers must finish synchronously: an async release here dies with
  // the process mid-unlink and leaks gate.lock naming a dead pid (reproduced
  // 2026-08-22 — every failed start left debris behind).
  process.on('exit', () => { lock.releaseSync(); });
  // A supervised child (the Gate service) is spawned with an IPC channel: a
  // {type:'shutdown'} message or a parent disconnect asks for the same
  // graceful close SIGINT gets, capped so a hung close cannot wedge the
  // supervisor's restart.
  let gate = null;
  const supervisedShutdown = () => {
    if (!gate) process.exit(0);
    const force = setTimeout(() => process.exit(0), 15000);
    force.unref?.();
    gate.close().then(
      () => { clearTimeout(force); process.exit(0); },
      () => { clearTimeout(force); process.exit(0); },
    );
  };
  if (process.send) {
    process.on('message', (message) => {
      if (message?.type === 'shutdown') supervisedShutdown();
    });
    process.on('disconnect', supervisedShutdown);
  }
  // From here on the process outlives a single call: without these two a
  // rejected promise or a stream 'error' with no listener exits the Gate and
  // takes every phone stream, call, terminal and in-flight turn with it.
  installProcessGuards();

  try {
    await migrateLegacyProviders({ sourceRoot: __dirname, gateHome });
    const { createGate } = await import('./core/server.mjs');
    gate = await createGate({
      root: __dirname,
      port,
      host,
      name: gateName,
      gateHome,
    });

    console.log(bootstrapTokenLine(gate.token));
    console.log(`Listening on ${host.includes(':') ? `[${host}]` : host}:${gate.port}`);
    if (isLoopbackHost(host)) {
      console.log('  loopback only: expose it with Tailscale Serve, or bind a Tailscale address with --host (a 0.0.0.0 bind also needs --allow-plaintext)');
    }
    console.log(`Manifest: http://127.0.0.1:${gate.port}/.well-known/gateway.json`);

    // Handle graceful shutdown. Capped like the supervised path: an SSE
    // response that outlives close() used to make this await hang forever.
    process.on('SIGINT', () => {
      console.log('\nShutting down...');
      const force = setTimeout(() => process.exit(0), 15000);
      force.unref?.();
      gate.close().then(
        () => { clearTimeout(force); process.exit(0); },
        () => { clearTimeout(force); process.exit(0); },
      );
    });
  } catch (err) {
    // Outside 'exit' the async release completes; releaseSync in the exit
    // handler above is then a no-op thanks to the shared released guard.
    await lock.release().catch(() => {});
    console.error(describeStartFailure(err, port));
    process.exit(startFailureExitCode(err));
  }
}

/**
 * The refusal line for a stored role this Gate does not know. Nothing is
 * issued and the request stays where it is, so the operator can still read it:
 * the wording says so instead of implying the request was used up. The role
 * came from a phone, so it is quoted and escaped rather than pasted raw.
 */
function unknownRoleLine(role) {
  const named = JSON.stringify(typeof role === 'string' ? role : String(role ?? ''));
  return `Error: The Gate does not know the role ${named}, so no grant was issued and the request is still waiting. Have the phone request pairing again with a role this Gate knows, or deny it on the pair page.`;
}

/** The one line approval prints: the device, never the token. */
function approvedLine(deviceId) {
  return `Approved device ${deviceId}. The phone collects its token through its signed status request; none is printed here.`;
}

/**
 * Say what the clamp removed, so a trimmed grant is never silent. Scope names
 * are a phone's words too, so they are quoted and escaped.
 */
function droppedScopesNote(dropped) {
  if (!Array.isArray(dropped) || dropped.length === 0) return '';
  const named = dropped.map((scope) => JSON.stringify(String(scope))).join(', ');
  return ` Dropped ${dropped.length} scope${dropped.length === 1 ? '' : 's'} this Gate does not know: ${named}.`;
}

/**
 * Handle 'pair' command: manage device pairing and tokens
 */
async function handlePair(args) {
  const [sub, ...rest] = args;
  const pairing = new PairingStore(join(__dirname, '.pairing.json'));
  const deviceTokens = new DeviceTokenStore(join(__dirname, '.device-tokens.json'));

  if (sub === 'open') {
    const minutesIndex = rest.indexOf('--minutes');
    const minutes = minutesIndex >= 0 ? Number(rest[minutesIndex + 1]) : 5;
    if (!Number.isFinite(minutes) || minutes <= 0) {
      console.error('Error: --minutes must be a positive number');
      process.exit(1);
    }
    const code = await pairing.openWindow(minutes * 60_000);
    if (typeof code !== 'string' || !/^[A-HJ-NP-Z2-9]{8}$/.test(code)) {
      console.error('Error: could not mint a pairing code; pairing window was not opened');
      process.exit(1);
    }
    console.log(`Pairing window open for ${minutes} minute(s). Code: ${code.slice(0, 4)}-${code.slice(4)} (single use).`);
    return;
  }

  if (sub === 'approve') {
    const requestId = rest[0];
    if (!requestId) {
      console.error('Error: Usage: node gate/cli.mjs pair approve <requestId>');
      process.exit(1);
    }
    // A pending row is a phone's claim, not a grant. Judge the role before
    // consuming the request, exactly as the /pair page does: `takePending` is
    // what removes it, so an unknown role must be refused while the request is
    // still on file, or a `pair list` the operator meant to act on goes empty.
    const pending = (await pairing.listPending()).find((request) => request.requestId === requestId);
    if (pending && !clampGrant(pending)) {
      console.error(unknownRoleLine(pending.role));
      process.exit(1);
    }
    const entry = await pairing.takePending(requestId);
    if (!entry) {
      console.error(`Error: No pending request "${requestId}". Run "pair list" to see open requests.`);
      process.exit(1);
    }
    // Issue only what the Gate knows, whatever the stored claim said: this file
    // may have been written by an older Gate or a phone asking for more than it
    // was offered. If the role changed in the moment between the check above
    // and this clamp, the grant is still refused — the same window the page
    // has, and the request is already gone either way.
    const grant = clampGrant(entry);
    if (!grant) {
      console.error(unknownRoleLine(entry.role));
      process.exit(1);
    }
    // The token is issued for the phone, but it is never printed: stdout can
    // land in a log the operator does not control. The phone reads its token
    // from the signed status route, so approving only names the device here.
    await deviceTokens.issue(entry.deviceId, { role: grant.role, scopes: grant.scopes });
    console.log(`${approvedLine(entry.deviceId)}${droppedScopesNote(grant.dropped)}`);
    return;
  }

  if (sub === 'revoke') {
    const deviceId = rest[0];
    if (!deviceId) {
      console.error('Error: Usage: node gate/cli.mjs pair revoke <deviceId>');
      process.exit(1);
    }
    const found = await deviceTokens.revoke(deviceId);
    console.log(found ? `Revoked device ${deviceId}.` : `No device "${deviceId}" on file.`);
    return;
  }

  if (sub === 'list') {
    const pending = await pairing.listPending();
    const devices = await deviceTokens.list();
    console.log('Pending requests:');
    for (const entry of pending) console.log(`  ${entry.requestId}  device=${entry.deviceId}  role=${entry.role}`);
    if (pending.length === 0) console.log('  (none)');
    console.log('Paired devices:');
    for (const entry of devices) console.log(`  ${entry.deviceId}  role=${entry.role}  ${entry.revoked ? '(revoked)' : ''}`);
    if (devices.length === 0) console.log('  (none)');
    return;
  }

  console.error('Usage: node gate/cli.mjs pair <open|approve|revoke|list>');
  process.exit(1);
}

/**
 * What each Windows service subcommand does when it really runs, in the
 * operator's words. `install` is absent on purpose — it has its own dry run
 * (serviceInstall below). The rest used to swallow `--dry-run`, so an operator
 * naming a no-change flag really disabled, stopped or deleted the service.
 * macOS previews every subcommand (launchd-agent.mjs) and stays untouched.
 */
const WINDOWS_SERVICE_EFFECTS = {
  run: 'start the supervisor that keeps the Gate alive',
  stop: 'stop the Gate and disable its task',
  start: 'enable the task and start the Gate',
  restart: 'ask the supervisor to restart the Gate',
  uninstall: 'stop the Gate and delete its task',
  status: 'report on the installed task without changing anything',
};

/**
 * The Windows service subcommands with no flags of their own: their address
 * comes from the installed task file (`installedServiceListen`), not the
 * command line, so a flag here cannot change what they do. Refused by name
 * like `--dry-run` was, never dropped: `service start --port 9500` used to
 * enable and start the task with no word that the port never applied.
 */
const NO_ARGUMENT_SERVICE_SUBS = new Set(['stop', 'start', 'restart', 'uninstall', 'status']);

async function handleService(args) {
  const sub = args[0];
  // macOS: a per-user LaunchAgent, launchd being the supervisor. The
  // Windows Scheduled Task path below is untouched.
  const backend = serviceBackendFor(process.platform);
  if (backend === 'launchd') {
    process.exitCode = await runLaunchdService(sub, args.slice(1), {
      codeRoot: join(__dirname, '..'),
      probe: (url) => probeLocalGate(url),
    });
    return;
  }
  if (backend !== 'windows-task') {
    console.error(unsupportedServiceMessage(process.platform));
    process.exit(1);
  }
  if (sub === 'install') return serviceInstall(args.slice(1));
  // A flag that promises "change nothing" must never be dropped where the
  // command really changes the machine: refuse it by name and let the operator
  // decide. Only install has a preview on Windows.
  if (Object.hasOwn(WINDOWS_SERVICE_EFFECTS, sub) && args.includes('--dry-run')) {
    console.error(
      `Error: service ${sub} does not support --dry-run on Windows; it would really ${WINDOWS_SERVICE_EFFECTS[sub]}. Re-run without the flag.`,
    );
    process.exit(1);
  }
  if (NO_ARGUMENT_SERVICE_SUBS.has(sub) && args.length > 1) {
    console.error(
      `Error: service ${sub} takes no arguments on Windows; it would really ${WINDOWS_SERVICE_EFFECTS[sub]}. Re-run without "${args.slice(1).join(' ')}".`,
    );
    process.exit(1);
  }
  if (sub === 'run') return serviceRun(args.slice(1));
  if (sub === 'stop') return serviceStop();
  if (sub === 'start') return serviceStart();
  if (sub === 'restart') return serviceRestart();
  if (sub === 'uninstall') return serviceUninstall();
  if (sub === 'status') return serviceStatus();
  console.error('Usage: node gate/cli.mjs service <install|run|stop|start|restart|status|uninstall>');
  process.exit(1);
}

/**
 * The checkout the supervised Gate runs from. Gate state (tokens, pairing,
 * registry) lives in this folder — running from anywhere else orphans the
 * paired phones.
 */
const SERVICE_CODE_ROOT = 'C:\\Projects\\Versutus';
const GATE_PORT = 8760;

/**
 * The manifest URL to probe for a supervisor bound to `host`:`port`. 0.0.0.0
 * and :: answer on loopback too; any other address has to be probed where it
 * listens. A missing value means the Gate's own default, as before the
 * install flags were carried through.
 */
function serviceManifestUrl({ host, port } = {}) {
  const probeHost = host && !/^(0\.0\.0\.0|::|\[::\])$/.test(host) ? host : '127.0.0.1';
  const hostPart = probeHost.includes(':') ? `[${probeHost}]` : probeHost;
  return `http://${hostPart}:${port ?? GATE_PORT}/.well-known/gateway.json`;
}

/**
 * What the installed task tells its supervisor. `service stop`/`status` have
 * no arguments of their own and the supervisor may not be running yet, so the
 * task file `service install` wrote is the record. A missing or unreadable
 * file falls back to the Gate's defaults, exactly the old hard-coded probe.
 */
function installedServiceListen(paths) {
  try {
    return taskRunArgs(readFileSync(paths.xml, 'utf16le'));
  } catch {
    return {};
  }
}

function serviceUser() {
  return process.env.USERNAME ? `${process.env.USERDOMAIN || 'USER'}\\${process.env.USERNAME}` : process.env.USER;
}

function servicePaths(gateHome = resolveGateHome()) {
  const dir = join(gateHome, 'service');
  return {
    gateHome,
    dir,
    xml: join(dir, 'VersutusGate.xml'),
    state: join(dir, 'supervisor.json'),
    control: join(dir, 'control.json'),
  };
}

function schtasks(taskArgs) {
  return execFileSync('schtasks', taskArgs, { encoding: 'utf8', windowsHide: true });
}

function serviceGitHead(codeRoot) {
  try {
    return execFileSync('git', ['-C', codeRoot, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  } catch {
    return null;
  }
}

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function serviceInstall(args = []) {
  // The task launches `service run` headless with no environment block, so a
  // flag accepted here and not written into its arguments is a silent no-op:
  // the operator believes the bind address changed while the Gate keeps its
  // own default. Resolve both the way `start` does, then bake what the
  // operator gave into the task (the LaunchAgent's EnvironmentVariables
  // counterpart — launchd-agent.mjs:89-95).
  const hostResolution = resolveStartHost(args);
  if (hostResolution.error) {
    console.error(`Error: ${hostResolution.error}`);
    process.exit(1);
  }
  const portResolution = resolveStartPort(args);
  if (portResolution.error) {
    console.error(`Error: ${portResolution.error}`);
    process.exit(1);
  }
  if (classifyBindHost(hostResolution.host) === 'plaintext' && !resolvePlaintextAck(args, process.env)) {
    console.error(`Error: ${plaintextBindError(hostResolution.host)}`);
    process.exit(1);
  }
  const hostGiven = args.includes('--host') || Boolean(process.env.VERSUTUS_GATE_HOST?.trim());
  const portGiven = args.includes('--port') || Boolean(process.env.VERSUTUS_GATE_PORT);
  const paths = servicePaths();
  const definition = buildTaskDefinition({
    user: serviceUser(),
    codeRoot: SERVICE_CODE_ROOT,
    host: hostGiven ? hostResolution.host : undefined,
    port: portGiven ? portResolution.port : undefined,
    allowPlaintext: resolvePlaintextAck(args, process.env),
  });
  if (args.includes('--dry-run')) {
    // The Windows counterpart of runLaunchdService's dry run: show the task
    // and the exact commands before anything is registered. Without this the
    // flag was silently dropped here and the install really happened.
    console.log('Dry run: nothing written, nothing registered.');
    console.log(`Would write ${paths.xml}:`);
    console.log(definition.xml.trimEnd());
    console.log('Would run:');
    console.log(`  schtasks /Create /TN ${TASK_NAME} /XML "${paths.xml}" /F`);
    console.log(`  schtasks /Run /TN ${TASK_NAME}`);
    return;
  }
  mkdirSync(paths.dir, { recursive: true });
  writeTaskFile(definition.xml, paths.xml);
  schtasks(['/Create', '/TN', TASK_NAME, '/XML', paths.xml, '/F']);
  schtasks(['/Run', '/TN', TASK_NAME]);
  console.log(`service installed from ${SERVICE_CODE_ROOT} at ${serviceGitHead(SERVICE_CODE_ROOT)}`);
  if (hostGiven || portGiven) {
    console.log(`  bind address: ${hostResolution.host}:${portResolution.port} (task arguments)`);
  }
}

async function serviceRun(args = []) {
  // Resolve the listen address the way `start` does: the task's arguments
  // first (the installed flags serviceInstall wrote), then
  // VERSUTUS_GATE_HOST/PORT, then the Gate defaults. Resolving it here is what
  // keeps the health probe and the child it supervises on one address.
  const hostResolution = resolveStartHost(args);
  if (hostResolution.error) {
    console.error(`Error: ${hostResolution.error}`);
    process.exit(1);
  }
  const portResolution = resolveStartPort(args);
  if (portResolution.error) {
    console.error(`Error: ${portResolution.error}`);
    process.exit(1);
  }
  const listen = { host: hostResolution.host, port: portResolution.port };
  const paths = servicePaths();
  mkdirSync(paths.dir, { recursive: true });
  // One supervisor per machine: a second `service run` (a stale task entry
  // firing twice, a manual launch) must refuse instead of double-spawning.
  const lock = await acquireInstanceLock(paths.dir, { name: 'supervisor.lock' });
  const rlog = new RotatingLog(join(paths.gateHome, 'logs'));
  // The supervisor outlives the Gate on purpose, so nothing in its own plumbing
  // may take it down: with Node's defaults a rejected promise or a throw in the
  // poll, the state write or the log sink exits the process, and the Scheduled
  // Task brings it back a minute later with the Gate down for all of it. Every
  // write to the log is therefore wrapped — a sink that fails (full disk,
  // rotated-away file) must not throw inside the handler installed to catch
  // throws.
  const guard = (write) => (message) => {
    try {
      write(message);
    } catch (error) {
      console.error(`supervisor log write failed: ${error.message}`);
    }
  };
  const say = guard((message) => rlog.write('supervisor', `${message}\n`));
  const sayGate = (stream) => guard((chunk) => rlog.write('gate', chunk, stream));
  // A control file that outlived the supervisor it was written for is not an
  // instruction to this one. `service stop` writes it and waits; if the
  // supervisor was already gone (a crash, a hard kill, a stopped task) nothing
  // ever consumes it, and the file sits there until the next start reads it two
  // seconds in and shuts the Gate straight back down. It is cleared here — and
  // only here, after the lock, so a duplicate `service run` that refuses to
  // start cannot eat the stop its live twin is waiting for. A file this process
  // cannot remove is not a reason to refuse: the poll's own read is wrapped, and
  // a supervisor that will not start is a silent outage.
  try {
    rmSync(paths.control, { force: true });
  } catch (error) {
    say(`stale control file could not be cleared: ${error.message}`);
  }
  // Installed before anything else can throw. `exit: () => {}` keeps the
  // guard's logging and drops its deliberate exit: here an unexpected error is
  // a failed attempt, which the supervisor's own backoff already handles.
  // (`gate start` keeps the guards' exit-on-fatal semantics — that process is
  // the Gate, not the thing that watches over it.)
  installProcessGuards({ log: say, exit: () => {} });

  // This task is revived every 5 minutes, so it must never refuse: a refusal
  // here is a silent outage. A plaintext bind without acknowledgement is
  // warned about loudly and the Gate still starts. The child `start` gets
  // --allow-plaintext for that reason, since it would otherwise refuse.
  const plaintext = classifyBindHost(listen.host) === 'plaintext';
  const acknowledged = resolvePlaintextAck(args, process.env);
  if (plaintext && !acknowledged) {
    const warning = `WARNING: ${plaintextBindError(listen.host)} Continuing anyway because this supervisor must not refuse.`;
    console.error(warning);
    say(warning);
  }

  const spawnGate = () => {
    const child = spawn(
      process.execPath,
      // Explicit flags keep the child on exactly the address probed below;
      // resolving both from the same source makes it what `start` would pick.
      [
        join(SERVICE_CODE_ROOT, 'gate', 'cli.mjs'), 'start', '--host', listen.host, '--port', String(listen.port),
        ...(plaintext ? ['--allow-plaintext'] : []),
      ],
      { cwd: SERVICE_CODE_ROOT, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true },
    );
    // Separate stream keys: a half line held from stdout must never be glued
    // onto stderr's text, or a `Token:` line escapes redaction.
    child.stdout?.on('data', sayGate('stdout'));
    child.stderr?.on('data', sayGate('stderr'));
    return child;
  };
  const probe = async () => (await probeLocalGate(
    serviceManifestUrl(listen),
    (url) => fetch(url, { signal: AbortSignal.timeout(10000) }),
  )).reachable;
  const killTree = (pid) => {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  };

  let resolveStopped;
  const stopped = new Promise((resolve) => { resolveStopped = resolve; });
  const sup = new Supervisor({
    spawnGate,
    probe,
    killTree,
    // A failed state write (the service dir vanished, a locked file) loses the
    // `service status` view, not the supervisor — `service stop` then waits out
    // its 20 s bound and tree-kills on the port check instead.
    writeState: (state) => {
      try {
        writeFileSync(paths.state, JSON.stringify(state, null, 2));
      } catch (error) {
        say(`state write failed: ${error.message}`);
      }
    },
    log: say,
    codeRoot: SERVICE_CODE_ROOT,
    gitHead: serviceGitHead(SERVICE_CODE_ROOT),
  });
  say(`supervisor starting (code root ${SERVICE_CODE_ROOT}, bind ${listen.host}:${listen.port})`);
  sup.start();

  // `service stop|restart` talks to the supervisor through this file — a
  // named pipe would die with the very crash the supervisor survives.
  const poll = setInterval(() => {
    let action = null;
    try {
      action = JSON.parse(readFileSync(paths.control, 'utf8')).action;
    } catch {
      return;
    }
    // Everything past the read is best-effort: a throw here (an undeletable
    // control file, a failing stop) is logged and the interval keeps running,
    // so a transient fault cannot end the process that keeps the Gate alive.
    try {
      rmSync(paths.control, { force: true });
      if (action === 'stop') {
        clearInterval(poll);
        sup.stop().then(() => resolveStopped(), (error) => {
          say(`stop failed: ${error?.message ?? error}`);
          resolveStopped();
        });
      } else if (action === 'restart') {
        sup.requestRestart();
      }
    } catch (error) {
      say(`control action "${action}" failed: ${error?.message ?? error}`);
    }
  }, 2000);

  process.on('SIGINT', () => {
    clearInterval(poll);
    sup.stop().then(() => resolveStopped(), (error) => {
      say(`stop failed: ${error?.message ?? error}`);
      resolveStopped();
    });
  });
  await stopped;
  rlog.close();
  await lock.release().catch(() => {});
}

async function serviceStop() {
  const paths = servicePaths();
  // The task file names the port this Gate was installed on; the fallback
  // probes are worthless against a hard-coded 8760 when it was not.
  const manifest = serviceManifestUrl(installedServiceListen(paths));
  // The folder can be gone — a cleaned home, a second VERSUTUS_GATE_HOME —
  // while the scheduled task outlives it. Recreate it as `service restart`
  // does, before touching the machine: without the folder the control write
  // below dies with a raw ENOENT, `/End` and the tree-kill fallback never
  // run, and the task is left disabled while the Gate keeps answering.
  mkdirSync(paths.dir, { recursive: true });
  // Disable FIRST: otherwise the 5-minute time trigger revives the
  // supervisor while we are stopping it.
  schtasks(['/Change', '/TN', TASK_NAME, '/DISABLE']);
  writeFileSync(paths.control, JSON.stringify({ action: 'stop' }));
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      if (JSON.parse(readFileSync(paths.state, 'utf8')).status === 'stopped') break;
    } catch {
      // No state yet — keep waiting for the supervisor to get there.
    }
    await sleepMs(500);
  }
  try {
    schtasks(['/End', '/TN', TASK_NAME]);
  } catch {
    // Already ended is the outcome we wanted anyway.
  }
  // Tree-kill leftovers only when the port proves someone is still holding it
  // — a stale supervisor.json pid may have been recycled by Windows.
  // The default probe is now bounded (diagnostics.PROBE_TIMEOUT_MS): a listener
  // that accepts the connection and never answers headers used to hang both
  // probes below forever, so the taskkill fallback and this command's own
  // completion never happened.
  const stillUp = await probeLocalGate(manifest);
  if (stillUp.reachable) {
    try {
      const state = JSON.parse(readFileSync(paths.state, 'utf8'));
      for (const pid of [state.supervisorPid, state.childPid]) {
        if (!Number.isInteger(pid)) continue;
        try {
          execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        } catch {
          // Dead already — the port check below is the real verdict.
        }
      }
    } catch {
      // No state to name a pid; the port check below still applies.
    }
  }
  const closedBy = Date.now() + 20000;
  while (Date.now() < closedBy) {
    if (!(await probeLocalGate(manifest)).reachable) break;
    await sleepMs(500);
  }
  console.log('service stopped');
}

async function serviceStart() {
  schtasks(['/Change', '/TN', TASK_NAME, '/ENABLE']);
  schtasks(['/Run', '/TN', TASK_NAME]);
  console.log('service started');
}

async function serviceRestart() {
  const paths = servicePaths();
  mkdirSync(paths.dir, { recursive: true });
  writeFileSync(paths.control, JSON.stringify({ action: 'restart' }));
  console.log('restart requested');
}

async function serviceUninstall() {
  await serviceStop();
  try {
    schtasks(['/Delete', '/TN', TASK_NAME, '/F']);
  } catch (error) {
    console.error(`task delete failed: ${error.message}`);
    process.exit(1);
  }
  console.log('service uninstalled');
}

async function serviceStatus() {
  const paths = servicePaths();
  const manifest = serviceManifestUrl(installedServiceListen(paths));
  let taskInfo = '';
  try {
    taskInfo = schtasks(['/Query', '/TN', TASK_NAME, '/V', '/FO', 'LIST']);
    console.log(taskInfo.trim());
  } catch (error) {
    console.log(`task query failed: ${error.message}`);
  }
  let state = null;
  try {
    state = JSON.parse(readFileSync(paths.state, 'utf8'));
    console.log(JSON.stringify(state, null, 2));
  } catch {
    console.log('no supervisor state');
  }
  const probe = await probeLocalGate(manifest);
  console.log(`manifest: ${probe.reachable ? 'reachable' : 'UNREACHABLE'} (${probe.detail})`);
  if (!probe.reachable || state?.status !== 'running') process.exit(1);
}

async function handleDoctor(args = []) {
  const user = process.env.USERNAME ? `${process.env.USERDOMAIN || 'USER'}\\${process.env.USERNAME}` : process.env.USER;
  const gateHome = resolveGateHome();
  const portResolution = resolveStartPort(args);
  if (portResolution.error) {
    console.error(`Error: ${portResolution.error}`);
    process.exit(1);
  }
  const listen = `http://127.0.0.1:${portResolution.port}`;
  const vault = new CredentialVault({ gateHome });
  const [environmentFindings, storeFindings, serverProbe] = await Promise.all([
    diagnoseEnvironmentRecords(join(gateHome, 'config', 'environments'), { vault }),
    diagnoseBotGroupStore(gateHome),
    probeLocalGate(`${listen}/.well-known/gateway.json`),
  ]);
  // The bind address the Gate is configured for: a flag or env var wins, else
  // the installed task's arguments, else the Gate's default. Informational only.
  const installed = installedServiceListen(servicePaths());
  const explicit = args.includes('--host') || process.env.VERSUTUS_GATE_HOST?.trim();
  const hostResolution = resolveStartHost(args);
  const configuredHost = explicit || !installed.host ? hostResolution.host : installed.host;
  const acknowledged = resolvePlaintextAck(args, process.env) || installed.allowPlaintext === true;
  const bindFindings = configuredHost && classifyBindHost(configuredHost) === 'plaintext'
    ? [{
      severity: 'warn',
      environment: null,
      message: `bind ${configuredHost} exposes bearer tokens over plain HTTP`
        + (acknowledged
          ? ' (acknowledged with --allow-plaintext)'
          : ' without --allow-plaintext; use a Tailscale address or Tailscale Serve instead'),
    }]
    : [];
  const findings = [...environmentFindings, ...storeFindings, ...bindFindings];
  const vaultCheck = await checkCredentialBackend(vault.backend);
  console.log(doctor({
    user,
    gateHome,
    listen,
    vaultCheck,
    serverProbe,
    environmentFindings: findings,
  }));
  // Scriptable verdict: a health check that always exits 0 cannot gate a demo.
  // A vault that cannot seal or open credentials is the same kind of failure:
  // every provider key and Hermes API key binding silently stops resolving.
  if (!vaultCheck.ok || findings.some((finding) => finding.severity === 'error')) {
    process.exitCode = 1;
  }
}

/**
 * Install, inspect and report the local PC voice runtime.
 */
async function handleVoice(args = []) {
  const sub = args[0];
  const paths = voicePaths();
  if (sub === 'install') {
    const result = await installVoice({
      paths,
      cpu: args.includes('--cpu'),
      ttsInt8: args.includes('--tts-int8'),
      runUv: uvRunner(),
      fetch: globalThis.fetch,
      log: (message) => console.log(`[voice] ${message}`),
    });
    console.log(`[voice] installed ${result.models.length} model(s) into ${paths.models}`);
    return;
  }
  if (sub === 'doctor') {
    if (args.includes('--tts-int8')) {
      await fetchVoiceTtsInt8({ paths, log: (message) => console.log(`[voice] ${message}`) });
    }
    const report = voiceDoctor({ paths, log: (message) => console.log(`[voice] ${message}`) });
    for (const check of report.checks) {
      console.log(`${check.ok ? 'ok  ' : 'FAIL'} ${check.name}: ${check.detail}`);
    }
    if (!report.ok) process.exitCode = 1;
    return;
  }
  if (sub === 'status') {
    const status = voiceStatus({ paths, includeRuntime: true });
    console.log(JSON.stringify(status, null, 2));
    if (Object.keys(status.engines.local.ortPackages ?? {}).length > 1) process.exitCode = 1;
    return;
  }
  console.error('Usage: node gate/cli.mjs voice <install [--cpu] [--tts-int8]|doctor [--tts-int8]|status>');
  process.exit(1);
}

/**
 * Main CLI entry point
 */
async function main() {
  const [, , command, ...args] = process.argv;

  if (!command || command === 'help' || command === '-h' || command === '--help') {
    console.log('Versutus Gate CLI');
    console.log('');
    console.log('Usage: node gate/cli.mjs <command> [options]');
    console.log('');
    console.log('Commands:');
    console.log('  add <id> --kind <kind-id>');
    console.log('    Scaffold a new capability instance in gate/registry/<id>.json,');
    console.log('    pre-filled from the kind\'s declared config fields');
    console.log('');
    console.log('  add-kind <kind-id> --label "<label>" --family <family>');
    console.log('    Scaffold a new capability kind module at');
    console.log('    gate/core/capabilities/<kind-id>/kind.mjs');
    console.log('');
    console.log('  add-environment <id> --adapter <adapter-id> --path <executable> [--root <workspace>]');
    console.log('    Register a CLI environment (hermes, codex, claude-code, opencode) in Gate home');
    console.log('');
    console.log('  remove-environment <id>');
    console.log('    Delete a CLI environment record from Gate home — also the recovery');
    console.log('    path when a record is too corrupt to read; no Gate restart needed');
    console.log('');
    console.log('  start [--allow-origin <origin>[,<origin>...]] [--port <n>] [--host <ip>]');
    console.log('    Start the Gate HTTP server (default port 8760; --port or');
    console.log('    VERSUTUS_GATE_PORT names another, e.g. a demo Gate beside a');
    console.log('    running production one). A second instance also needs its own');
    console.log('    home: set VERSUTUS_GATE_HOME to a different folder — the');
    console.log('    instance lock is taken per home, so two Gates sharing one');
    console.log('    home cannot run at the same time.');
    console.log('    --allow-origin names browser origins (web demo target) that may');
    console.log('    call this Gate cross-origin; off by default');
    console.log('    --host names the bind address (default 127.0.0.1, for Tailscale');
    console.log('    Serve; 0.0.0.0 listens on every interface)');
    console.log('');
    console.log('  pair <open|approve|revoke|list>');
    console.log('    Manage device pairing and access tokens');
    console.log('    open [--minutes N]  Open the pairing window (default 5 minutes)');
    console.log('    approve <requestId> Approve a pending access request; the phone');
    console.log('                        collects its own token, nothing is printed');
    console.log('    revoke <deviceId>   Revoke a device\'s access token');
    console.log('    list                List pending requests and paired devices');
    console.log('');
    console.log('  service <install|run|stop|start|restart|status|uninstall>');
    console.log('    Supervise the Gate as a per-user Windows Scheduled Task');
    console.log('    (hidden, logon + every-5-minute triggers). install registers');
    console.log('    and starts it; run is the supervisor the task launches;');
    console.log('    status exits 1 unless the Gate answers.');
    console.log('    macOS: a per-user LaunchAgent (com.versutus.gate in');
    console.log('    ~/Library/LaunchAgents; launchd restarts it, no `run`).');
    console.log('    install [--host <ip>] [--port <n>] writes the bind address');
    console.log('    and (re)loads it (reloads one already loaded): Windows');
    console.log('    carries it in the task\'s `service run` arguments, macOS in');
    console.log('    the plist EnvironmentVariables, so --host 0.0.0.0 keeps');
    console.log('    tailnet/phone access. install --dry-run names the task and');
    console.log('    commands it would use and changes nothing; on Windows, run');
    console.log('    refuses --dry-run, and stop/start/restart/status/uninstall');
    console.log('    take no flags at all (any flag is refused); --node is');
    console.log('    macOS-only.');
    console.log('');
    console.log('  doctor');
    console.log('    Inspect the Gate machine: local listener and every CLI');
    console.log('    environment record (JSON, schema/corruption, executable on');
    console.log('    disk, credential bindings resolvable in the vault).');
    console.log('    Exit code 1 when a record has a problem.');
    console.log('');
    console.log('  voice <install [--cpu] [--tts-int8]|doctor [--tts-int8]|status>');
    console.log('    Install and inspect the local PC voice models (M5). install');
    console.log('    creates the uv venv and downloads the locked models; doctor');
    console.log('    checks the venv, GPU and models load; status prints the');
    console.log('    engine capabilities the phone reads.');
    console.log('');
    console.log('Environment variables:');
    console.log('  GATE_NAME  - Name of the Gate (defaults to "Versutus Gate")');
    console.log('  VERSUTUS_GATE_HOME - Where this Gate keeps its records and state');
    console.log('    (default %LOCALAPPDATA%\\Versutus\\Gate on Windows). Give a');
    console.log('    second/demo Gate its OWN folder here, or the instance lock');
    console.log('    refuses to start beside a running one.');
    console.log('  VERSUTUS_GATE_PORT - Listen port for start/doctor (default 8760;');
    console.log('    a --port flag wins over this)');
    console.log('  VERSUTUS_GATE_HOST - Bind address for start (default 127.0.0.1;');
    console.log('    0.0.0.0 accepts tailnet/LAN connections; a --host flag wins)');
    console.log('  VERSUTUS_GATE_DEFAULT_BACKEND - Backend id a chat or voice call');
    console.log('    without a backendId uses when it is ready (else the first ready one)');
    console.log('  VERSUTUS_GATE_VAULT - Credential store: dpapi, keychain or file');
    console.log('    (default: dpapi on Windows, keychain on macOS, file elsewhere)');
    console.log('  VERSUTUS_GATE_ALLOW_ORIGIN - Browser origins allowed to call this');
    console.log('    Gate cross-origin (web demo target), comma-separated');
    console.log('');
    process.exit(0);
  }

  if (command === 'add') {
    await handleAdd(args);
  } else if (command === 'add-environment') {
    await handleAddEnvironment(args);
  } else if (command === 'remove-environment') {
    await handleRemoveEnvironment(args);
  } else if (command === 'add-kind') {
    await handleAddKind(args);
  } else if (command === 'start') {
    await handleStart(args);
  } else if (command === 'pair') {
    await handlePair(args);
  } else if (command === 'service') {
    await handleService(args);
  } else if (command === 'doctor') {
    await handleDoctor(args);
  } else if (command === 'voice') {
    await handleVoice(args);
  } else {
    console.error(`Error: unknown command "${command}"`);
    console.error('Run "node gate/cli.mjs help" for usage');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err.message);
  process.exit(1);
});
