import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { CodingTools } from '@/components/gateway/coding-tools';
import { EnvironmentCard } from '@/components/gateway/environment-card';
import { EnvironmentRegistrationForm } from '@/components/gateway/environment-registration-form';
import { EnvironmentRunLauncher } from '@/components/gateway/environment-run-launcher';
import { EmptyState, ErrorCard, RowGroup, RowGroupRow, Skeleton } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { connectCodingTool, createEnvironmentClient, readCodingTools, buildEnvironmentUpdatePatch, snapshotToEditInput, type CodingTool, type CreateEnvironmentInput } from '@/lib/gateway/environment-client';
import { createProviderClient } from '@/lib/gateway/provider-client';
import type { EnvironmentAdapter, EnvironmentSnapshot } from '@/lib/gateway/environment-types';
import type { ProviderSnapshot } from '@/lib/gateway/provider-types';

/** CLI agents attached to the Gate: OpenCode, Codex, Claude Code, Hermes. */
export function EnvironmentsSection() {
  const { status, gatewayRequest, gatewayFetch } = useGateway();
  const client = useMemo(() => createEnvironmentClient(gatewayRequest, gatewayFetch), [gatewayRequest, gatewayFetch]);
  const providerClient = useMemo(() => createProviderClient(gatewayRequest), [gatewayRequest]);
  const [environments, setEnvironments] = useState<EnvironmentSnapshot[]>([]);
  const [codingTools, setCodingTools] = useState<CodingTool[] | null>(null);
  const [busyTool, setBusyTool] = useState<string | null>(null);
  const [adapters, setAdapters] = useState<EnvironmentAdapter[]>([]);
  const [providers, setProviders] = useState<ProviderSnapshot[]>([]);
  const [registering, setRegistering] = useState(false);
  const [editing, setEditing] = useState<EnvironmentSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [runTarget, setRunTarget] = useState<EnvironmentSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  /** Why the Gate refused the agent being saved: said in its sheet. */
  const [formFailure, setFormFailure] = useState<string | null>(null);
  // Two taps in one frame come off the same render.
  const saving = useRef(false);

  const load = useCallback(async () => {
    if (status !== 'connected') {
      setError('Connect to a Gate to manage CLI environments.');
      setLoaded(true);
      return;
    }
    try {
      setEnvironments(await client.list());
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
    // An old Gate has no tools route, so CodingTools shows only "Something else".
    if (gatewayFetch) {
      try {
        setCodingTools(await readCodingTools(gatewayFetch));
      } catch {
        setCodingTools(null);
      }
    } else {
      setCodingTools(null);
    }
    // Registration extras — an older Gate lists environments without them.
    try {
      setAdapters(await client.listAdapters());
    } catch {
      setAdapters([]);
    }
    try {
      setProviders(await providerClient.list());
    } catch {
      setProviders([]);
    } finally {
      setLoaded(true);
    }
  }, [client, gatewayFetch, providerClient, status]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  async function register(input: CreateEnvironmentInput) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    setFormFailure(null);
    try {
      await client.create(input);
      setRegistering(false);
      // Probe immediately so a bad path or unsupported version shows up now,
      // not the first time a run is attempted.
      await client.check(input.id).catch(() => undefined);
      await load();
    } catch (caught) {
      setFormFailure(caught instanceof Error ? caught.message : String(caught));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  /**
   * Save an edited environment. Only the form-owned fields go over the wire
   * (the Gate merges them), then the same immediate probe as registration —
   * a fixed path should prove itself before the operator tries a run again.
   */
  async function saveEdit(input: CreateEnvironmentInput) {
    const target = editing;
    if (!target || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    setFormFailure(null);
    try {
      await client.update(target.id, buildEnvironmentUpdatePatch(input, target));
      setEditing(null);
      await client.check(target.id).catch(() => undefined);
      await load();
    } catch (caught) {
      setFormFailure(caught instanceof Error ? caught.message : String(caught));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function removeEnvironment(id: string) {
    setError(null);
    try {
      await client.remove(id);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  /**
   * Run one card lifecycle tap (Check/Start/Stop) the way removeEnvironment
   * runs a remove: the refusal lands in the section ErrorCard, and only a
   * success reloads so the card shows the fresh state.
   */
  async function runCardAction(id: string, action: 'check' | 'start' | 'stop') {
    setError(null);
    try {
      await client[action](id);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  async function connectTool(tool: 'grok' | 'antigravity') {
    if (!gatewayFetch || busyTool) return;
    setBusyTool(tool);
    setError(null);
    try {
      await connectCodingTool(gatewayFetch, tool);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      await load().catch(() => undefined);
    } finally {
      setBusyTool(null);
    }
  }

  // A closed sheet takes its refusal with it.
  if (formFailure && !registering && !editing) setFormFailure(null);

  const canRegister = status === 'connected' && adapters.length > 0;

  return (
    <>
      {error ? (
        <ErrorCard
          cause={error}
          affected="CLI environments on this Gate"
          next={status === 'connected' ? 'Retry, or check the Gate log for the failing call.' : 'Connect to the Gate first.'}
          onRetry={() => void load()}
        />
      ) : null}

      {!loaded && status === 'connected' ? (
        <>
          <Skeleton height={96} style={{ marginBottom: Spacing.three }} />
          <Skeleton height={96} />
        </>
      ) : null}

      {loaded && environments.length === 0 && !registering && !editing && status === 'connected' && !error ? (
        <EmptyState
          icon={{ ios: 'terminal', android: 'terminal', web: 'terminal' }}
          title="No agent yet"
          description="Connect Hermes, Codex, OpenCode or Claude Code."
        />
      ) : null}

      {environments.length > 0 || canRegister ? (
        <RowGroup>
          {environments.map((environment) => (
            <EnvironmentCard
              key={environment.id}
              environment={environment}
              onCheck={() => void runCardAction(environment.id, 'check')}
              onStart={() => void runCardAction(environment.id, 'start')}
              onStop={() => void runCardAction(environment.id, 'stop')}
              onRun={() => setRunTarget(environment)}
              onEdit={() => { setRegistering(false); setEditing(environment); }}
              onRemove={() => void removeEnvironment(environment.id)}
            />
          ))}
          {canRegister ? (
            <RowGroupRow
              title="New agent"
              icon={{ ios: 'plus', android: 'add', web: 'add' }}
              onPress={() => {
                setEditing(null);
                setRegistering(true);
              }}
            />
          ) : null}
        </RowGroup>
      ) : null}

      {loaded && status === 'connected' ? (
        <CodingTools
          tools={codingTools}
          busyTool={busyTool}
          onConnect={(tool) => void connectTool(tool)}
          onSomethingElse={() => {
            setEditing(null);
            setRegistering(true);
          }}
        />
      ) : null}

      {registering || editing ? (
        <EnvironmentRegistrationForm
          key={editing ? `edit-${editing.id}` : 'register'}
          adapters={adapters}
          providers={providers}
          initial={editing ? snapshotToEditInput(editing) : undefined}
          busy={busy}
          failure={formFailure}
          onSubmit={(input) => void (editing ? saveEdit(input) : register(input))}
          onCancel={() => { setRegistering(false); setEditing(null); setError(null); }}
        />
      ) : null}

      <EnvironmentRunLauncher
        environment={runTarget}
        client={client}
        visible={runTarget !== null}
        onClose={() => setRunTarget(null)}
      />
    </>
  );
}
