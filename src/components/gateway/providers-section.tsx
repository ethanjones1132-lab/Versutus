import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { OauthProgressSheet } from '@/components/gateway/oauth-progress-sheet';
import { ProviderCard } from '@/components/gateway/provider-card';
import { ProviderKeySheet } from '@/components/gateway/provider-key-sheet';
import { ProviderRegistrationForm } from '@/components/gateway/provider-registration-form';
import { SectionHead } from '@/components/tools/section-head';
import { EmptyState, ErrorCard, RowGroup, RowGroupRow, Skeleton, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { createProviderClient, type CreateProviderInput } from '@/lib/gateway/provider-client';
import {
  isOAuthAttemptPollUnsupported,
  isUnknownOAuthAttempt,
  OAUTH_ATTEMPT_MAX_POLL_FAILURES,
  oauthAttemptExpired,
  oauthAttemptPollDelay,
  resolveOAuthBeginDisplay,
} from '@/lib/gateway/provider-oauth';
import type { ProviderProfile, ProviderSnapshot } from '@/lib/gateway/provider-types';

/**
 * A gateway that cannot answer the profile read at all names that in prose:
 * `<method> is not supported by this gateway` (client.ts `rpcRequest`),
 * `Unknown method` (gate/core/server.mjs) or `<method> is not supported by
 * <kind>` (manifest-client.ts) — the shapes `isOAuthAttemptPollUnsupported`
 * already recognises. Such a Gate predates `providers.profiles.list`, so it has
 * no profiles to register from; that is an answer, not a failed read.
 */
function predatesProfilesRpc(caught: unknown): boolean {
  const message = caught instanceof Error ? caught.message : String(caught);
  return (
    message.includes('Unknown method') ||
    message.includes('unknown_method') ||
    message.includes('is not supported by')
  );
}

/** Model providers the Gate owns: registration, credentials, catalogs. */
export function ProvidersSection() {
  const { status, gatewayRequest, retryAutoConnect } = useGateway();
  const client = useMemo(() => createProviderClient(gatewayRequest), [gatewayRequest]);
  const [providers, setProviders] = useState<ProviderSnapshot[]>([]);
  const [profiles, setProfiles] = useState<ProviderProfile[]>([]);
  /**
   * What the profile read established, kept apart from `profiles.length`: an
   * empty list is the Gate saying it ships no profiles, while a failed read
   * says nothing about them — and the two used to render identically.
   * `missing` is a Gate that predates `providers.profiles.list`.
   */
  const [profilesRead, setProfilesRead] = useState<'listed' | 'missing' | 'failed'>('listed');
  const [registering, setRegistering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [oauthMessage, setOauthMessage] = useState('');
  const [oauthUrl, setOauthUrl] = useState<string | null>(null);
  const [oauthAttemptId, setOauthAttemptId] = useState<string | null>(null);
  /** The poll hit its failure bound and is waiting for an explicit retry. */
  const [oauthPollPaused, setOauthPollPaused] = useState(false);
  /** Bumped by Retry to restart the poll with a fresh failure count. */
  const [oauthPollGeneration, setOauthPollGeneration] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** Why the Gate refused the provider being added: said in its sheet. */
  const [addFailure, setAddFailure] = useState<string | null>(null);
  // Two taps in one frame come off the same render.
  const adding = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    if (status !== 'connected') {
      setError('Connect to a Gate to manage providers.');
      setLoaded(true);
      return;
    }
    try {
      setProviders(await client.list());
      setError(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
    // A Gate predating providers.profiles.list still lists fine — it answers
    // "unknown method" and simply cannot offer registration, so that answer
    // leaves the provider list and the section error alone. Any other refusal
    // is a read that failed: the section must name it (otherwise a Gate whose
    // read broke reads as a Gate with no profiles), and registration stays
    // reachable because a failed read never proved the Gate has none.
    try {
      setProfiles(await client.listProfiles());
      setProfilesRead('listed');
    } catch (caught) {
      setProfiles([]);
      if (predatesProfilesRpc(caught)) {
        setProfilesRead('missing');
      } else {
        setProfilesRead('failed');
        // Fill an empty slot only: a failed providers.list already names the
        // primary read, and its Retry re-runs both reads.
        setError((current) => current ?? (caught instanceof Error ? caught.message : String(caught)));
      }
    } finally {
      setLoaded(true);
    }
  }, [client, status]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  // Follow the OAuth attempt the begin answer named: while the Gate still
  // tracks it the browser authorization is pending; once the Gate consumes it
  // (`unknown attempt`) or its budget runs out, reload providers so the new
  // credential shows and name the outcome in the sheet. A Gate that predates
  // the attempt read keeps the fire-and-forget copy — no polling, no error.
  // A transient read failure backs off instead of hammering the Gate, and after
  // a finite run of them the poll stops in a named recovery state: only the
  // operator's Retry (which bumps `oauthPollGeneration`) starts it again.
  useEffect(() => {
    if (!oauthAttemptId) return;
    const attemptId = oauthAttemptId;
    let cancelled = false;
    let consecutiveFailures = 0;
    async function pollOnce(): Promise<boolean> {
      try {
        const attempt = await client.authAttempt(attemptId);
        if (cancelled) return false;
        // A readable attempt is progress: the next read returns to the shared
        // interval even if earlier reads failed.
        consecutiveFailures = 0;
        if (oauthAttemptExpired(attempt)) {
          setOauthMessage('Authorization expired before it completed. Try again.');
          setOauthPollPaused(false);
          setOauthAttemptId(null);
          void load();
          return false;
        }
        return true;
      } catch (caught) {
        if (cancelled) return false;
        if (isUnknownOAuthAttempt(caught)) {
          setOauthMessage('Authorization finished. Providers reloaded.');
          setOauthPollPaused(false);
          setOauthAttemptId(null);
          void load();
          return false;
        }
        if (isOAuthAttemptPollUnsupported(caught)) return false;
        consecutiveFailures += 1;
        if (consecutiveFailures >= OAUTH_ATTEMPT_MAX_POLL_FAILURES) {
          setOauthPollPaused(true);
          setOauthMessage('Could not check authorization. Retry to keep waiting.');
          return false;
        }
        return true;
      }
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    function schedule(delayMs: number) {
      if (cancelled) return;
      timer = setTimeout(() => {
        void pollOnce().then((keepGoing) => {
          if (keepGoing) schedule(oauthAttemptPollDelay(consecutiveFailures));
        });
      }, delayMs);
    }
    void pollOnce().then((keepGoing) => {
      if (keepGoing) schedule(oauthAttemptPollDelay(consecutiveFailures));
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [oauthAttemptId, client, load, oauthPollGeneration]);

  /** Restart a paused poll with a fresh failure count, without a second timer. */
  function retryOauthPoll() {
    if (!oauthAttemptId) return;
    setOauthPollPaused(false);
    setOauthMessage('Continue authorization in the desktop browser.');
    setOauthPollGeneration((generation) => generation + 1);
  }

  async function register(input: CreateProviderInput) {
    if (adding.current) return;
    adding.current = true;
    setBusy(true);
    setError(null);
    setAddFailure(null);
    try {
      await client.create(input);
      setRegistering(false);
      await load();
      // A provider without a key is inert, so go straight to the prompt.
      setEditingId(input.id);
    } catch (caught) {
      setAddFailure(caught instanceof Error ? caught.message : String(caught));
    } finally {
      adding.current = false;
      setBusy(false);
    }
  }

  /** Save the key, then prove it works rather than leaving it to be discovered later. */
  async function saveKey(id: string, value: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await client.setApiKey(id, value);
      const snapshot = await client.check(id);
      setEditingId(null);
      // Reload before the verdict lands: load() clears the section error once
      // the list reads, which would erase a verdict set ahead of it. A reload
      // that fails keeps its own error, so the verdict only fills an empty slot.
      await load();
      if (snapshot.readiness?.state === 'ready') {
        setNotice(`${snapshot.label} is ready.`);
      } else {
        const verdict = `${snapshot.label}: ${snapshot.readiness?.message ?? snapshot.readiness?.state ?? 'not ready'}`;
        setError((current) => current ?? verdict);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  // Registration needs a profile to name the vendor shape, so a Gate that lists
  // none — or predates the read — cannot register from here. A read that failed
  // is not that answer, it is unknown, so it must not hide the button.
  const canRegister =
    status === 'connected' && (profilesRead === 'failed' || profiles.length > 0);

  /**
   * Rename a provider's label on the Gate. The trimmed value is what reaches
   * `providers.update` -- the schema rejects empty strings and the Gate strips
   * nothing, so the phone is the right place to refuse whitespace the operator
   * could not see. The id stays in the path (not the patch); the Gate uses it
   * to look up the stored credential at `provider/${id}/api-key`, and a
   * renamed id would orphan the credential under a path the Gate cannot read.
   */
  const handleRename = useCallback(
    async (snapshotId: string, nextLabel: string) => {
      const trimmed = nextLabel.trim();
      if (!trimmed) return;
      try {
        await client.update(snapshotId, { label: trimmed });
      } finally {
        await load();
      }
    },
    [client, load],
  );

  /**
   * Run one card lifecycle tap (Check/Refresh/Disconnect/Disable/Delete/Enable)
   * the way saveKey surfaces a refusal: the reason lands in the section
   * ErrorCard, and only a success touches state — the map-snapshot replace for
   * check/refresh, a full load() for the rest.
   */
  async function runCardAction(
    id: string,
    action: 'check' | 'refresh' | 'disconnect' | 'disable' | 'delete' | 'enable',
  ) {
    setError(null);
    try {
      if (action === 'check') {
        const next = await client.check(id);
        setProviders((current) => current.map((item) => (item.id === id ? next : item)));
        return;
      }
      if (action === 'refresh') {
        const next = await client.refreshCatalog(id);
        setProviders((current) => current.map((item) => (item.id === id ? next : item)));
        return;
      }
      if (action === 'disconnect') {
        await client.disconnect(id);
      } else if (action === 'disable') {
        await client.update(id, { enabled: false });
      } else if (action === 'enable') {
        await client.update(id, { enabled: true });
      } else {
        await client.remove(id);
      }
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  return (
    <>
      {error ? (
        <ErrorCard
          cause={error}
          affected="Providers on this Gate"
          next={status === 'connected' ? 'Retry, or check the Gate log for the failing call.' : 'Connect to the Gate first.'}
          onRetry={() => {
            // The disconnected card names "Connect to the Gate first" — retrying
            // the read would only re-set the same error, so Retry re-runs the
            // connect cycle; the connected refusal retries the failing call.
            if (status === 'connected') {
              void load();
            } else {
              void retryAutoConnect();
            }
          }}
        />
      ) : null}
      {notice ? <Text variant="caption">{notice}</Text> : null}

      <SectionHead title="Providers" />

      {!loaded && status === 'connected' ? (
        <>
          <Skeleton height={96} style={{ marginBottom: Spacing.three }} />
          <Skeleton height={96} />
        </>
      ) : null}

      {loaded && providers.length === 0 && !registering && status === 'connected' && !error ? (
        <EmptyState
          icon={{ ios: 'square.stack.3d.up', android: 'layers', web: 'layers' }}
          title="No providers yet"
          description="Register a provider to give this Gate a model catalog."
        />
      ) : null}

      {providers.length > 0 || canRegister ? (
        <RowGroup>
          {providers.map((snapshot) => (
        <ProviderCard
          key={snapshot.id}
          snapshot={snapshot}
          onCheck={() => void runCardAction(snapshot.id, 'check')}
          onRefresh={() => void runCardAction(snapshot.id, 'refresh')}
          onDisconnect={() => void runCardAction(snapshot.id, 'disconnect')}
          onDisable={() => void runCardAction(snapshot.id, 'disable')}
          onDelete={() => void runCardAction(snapshot.id, 'delete')}
          onSetKey={() => setEditingId(snapshot.id)}
          onAuthorize={() => {
            void (async () => {
              setError(null);
              try {
                const answer = await client.beginAuth(snapshot.id);
                const display = resolveOAuthBeginDisplay(answer);
                setOauthUrl(display?.authorizationUrl ?? null);
                // Only a begin answer with something to open starts the
                // attempt poll; anything else keeps the fire-and-forget copy.
                setOauthAttemptId(display?.attemptId ?? null);
                setOauthPollPaused(false);
                setOauthMessage('Continue authorization in the desktop browser.');
              } catch (caught) {
                // A begin refusal (oauth not configured on the Gate) surfaces
                // as an error, not the progress sheet.
                setOauthUrl(null);
                setOauthAttemptId(null);
                setOauthPollPaused(false);
                setOauthMessage('');
                setError(caught instanceof Error ? caught.message : String(caught));
              }
            })();
          }}
          onEnable={() => void runCardAction(snapshot.id, 'enable')}
          onRename={(nextLabel) => handleRename(snapshot.id, nextLabel)}
        />
          ))}
          {canRegister ? (
            <RowGroupRow
              title="Add a provider"
              icon={{ ios: 'plus', android: 'add', web: 'add' }}
              onPress={() => {
                setAddFailure(null);
                setRegistering(true);
              }}
            />
          ) : null}
        </RowGroup>
      ) : null}

      {registering ? (
        <ProviderRegistrationForm
          profiles={profiles}
          busy={busy}
          failure={addFailure}
          onSubmit={(input) => void register(input)}
          onCancel={() => { setRegistering(false); setError(null); }}
        />
      ) : null}

      <ProviderKeySheet
        visible={editingId !== null}
        label={providers.find((provider) => provider.id === editingId)?.label ?? editingId ?? ''}
        busy={busy}
        onSubmit={(value) => { if (editingId) void saveKey(editingId, value); }}
        onClose={() => setEditingId(null)}
      />

      <OauthProgressSheet
        visible={!!oauthMessage}
        message={oauthMessage}
        authorizationUrl={oauthUrl ?? undefined}
        onRetry={oauthPollPaused ? retryOauthPoll : undefined}
        onClose={() => {
          setOauthMessage('');
          setOauthUrl(null);
          setOauthAttemptId(null);
          setOauthPollPaused(false);
        }}
      />
    </>
  );
}
