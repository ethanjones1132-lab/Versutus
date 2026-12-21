import {
  botProfileFeatures,
  botRuntimeFamily,
  botRuntimeLabel,
  botRuntimeWritable,
  type PublicBot,
} from '@/lib/gateway/bots';
import {
  buildEnvironmentRecord,
  parseExecutableArgs,
  snapshotToEditInput,
} from '@/lib/gateway/environment-client';
import type { EnvironmentAdapter, EnvironmentSnapshot } from '@/lib/gateway/environment-types';
import { rosterBackendFilters } from '@/lib/gateway/roster-filter';

// ADR 0017: any Agent Client Protocol agent joins the roster as one fixed Bot.
// The Gate reports its runtime as `acp:<agent name>`, so the app knows the
// family without a list of every ACP agent there is.

const ACP: EnvironmentAdapter = {
  adapterId: 'acp',
  adapterRevision: '1',
  supportedCliVersions: 'ACP protocol 1',
  protocols: ['acp'],
  capabilities: ['chat', 'sessions', 'tools', 'bots'],
  operations: [],
};

describe('ACP agent Bots', () => {
  it('belong to the acp family and are labelled with the agent name', () => {
    expect(botRuntimeFamily('acp:Gemini CLI')).toBe('acp');
    expect(botRuntimeLabel('acp:Gemini CLI')).toBe('Gemini CLI');
    expect(botRuntimeLabel('acp:')).toBe('ACP agent');
  });

  it('are fixed by the Gate and carry no Hermes profile features', () => {
    expect(botRuntimeWritable('acp:Goose')).toBe(false);
    expect(botProfileFeatures('acp:Goose')).toEqual({
      listenKey: false,
      memory: false,
      skills: false,
      routines: false,
    });
  });

  it('get a roster filter chip named after the agent, after the known runtimes', () => {
    const bots = [
      { id: 'acp:gemini', displayName: 'Gemini CLI', runtime: 'acp:Gemini CLI' },
      { id: 'codex', displayName: 'Codex', runtime: 'codex' },
    ] as PublicBot[];
    expect(rosterBackendFilters(bots)).toEqual([
      { id: 'codex', label: 'Codex' },
      { id: 'acp:gemini cli', label: 'Gemini CLI' },
    ]);
  });
});

describe('ACP environment records', () => {
  it('carry the start arguments only for the acp adapter', () => {
    const record = buildEnvironmentRecord({
      id: 'gemini-acp',
      adapter: ACP,
      executablePath: 'C:\\Tools\\gemini.cmd',
      executableArgs: ['--experimental-acp', ' '],
      workspaceRoot: 'C:\\Projects\\Demo',
    });
    expect(record.executable).toEqual({ path: 'C:\\Tools\\gemini.cmd', args: ['--experimental-acp'] });

    const other = buildEnvironmentRecord({
      id: 'hermes-local',
      adapter: { ...ACP, adapterId: 'hermes' },
      executablePath: 'C:\\Tools\\hermes.exe',
      executableArgs: ['acp'],
      workspaceRoot: 'C:\\Projects\\Demo',
    });
    expect(other.executable).toEqual({ path: 'C:\\Tools\\hermes.exe' });
  });

  it('splits typed arguments on whitespace and prefills them on edit', () => {
    expect(parseExecutableArgs('  --experimental-acp   --yolo ')).toEqual(['--experimental-acp', '--yolo']);
    expect(parseExecutableArgs('')).toEqual([]);
    const snapshot = {
      id: 'goose-acp',
      label: 'Goose',
      adapterId: 'acp',
      executable: { path: '/usr/local/bin/goose', args: ['acp'] },
      protocolPreference: ['acp'],
      providerRefs: [],
      workspacePolicy: { roots: ['/home/me'], defaultRoot: '/home/me', defaultSandbox: 'read_only', allowAdditionalRoots: false },
      lifecycle: { startup: 'on_demand', idleTimeoutSeconds: 300, maxConcurrentRuns: 1 },
    } as unknown as EnvironmentSnapshot;
    expect(snapshotToEditInput(snapshot).executableArgs).toEqual(['acp']);
  });
});
