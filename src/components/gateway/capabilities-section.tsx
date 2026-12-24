import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { Button, ConfirmSheet, RowGroup, RowGroupRow, Skeleton, Text, TextField } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { useGateway } from '@/context/gateway-provider';
import { looksLikeCredential, isProviderCredentialRef } from '@/lib/gateway/credential-shape';
import {
  defaultConfigForFields,
  isValidInstanceId,
  numberFieldError,
  parseFieldValue,
  stringifyFieldValue,
} from '@/lib/gateway/capability-form';
import type { GatewayCapabilityField, GatewayCapabilityKind } from '@/lib/portal/manifest';

type RegistryInstance = {
  id: string;
  kind: string;
  label: string;
  config: Record<string, unknown>;
};

type Draft = {
  mode: 'create' | 'edit';
  id: string;
  kind: string;
  label: string;
  values: Record<string, string>;
  secretValue: string;
};

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

/**
 * The capability-registry body: list, add, edit, delete, secrets. Rendered
 * inline on the Gate setup hub's Capabilities tab and by the standalone
 * /gateway/capabilities route — one editor, two doors, so the registry cannot
 * drift from whichever surface an operator enters through.
 */
export function CapabilitiesSection() {
  const { status, gatewayRequest, refreshCapabilities } = useGateway();
  const [kinds, setKinds] = useState<GatewayCapabilityKind[]>([]);
  const [instances, setInstances] = useState<RegistryInstance[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Whether the first kinds/instances read has landed (success or refusal).
  // The section mounts with kinds=[] and instances=[] before the deferred
  // first read, which is indistinguishable from a genuinely empty registry
  // without this flag.
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<RegistryInstance | null>(null);

  const load = useCallback(async () => {
    if (status !== 'connected') {
      setError('Connect to a Gate to manage capabilities.');
      setLoaded(true);
      return;
    }
    try {
      const [nextKinds, nextInstances] = await Promise.all([
        gatewayRequest<GatewayCapabilityKind[]>('registry.kinds.list'),
        gatewayRequest<RegistryInstance[]>('registry.instances.list'),
      ]);
      setKinds(Array.isArray(nextKinds) ? nextKinds : []);
      setInstances(Array.isArray(nextInstances) ? nextInstances : []);
      setError(null);
      setLoaded(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setLoaded(true);
    }
  }, [gatewayRequest, status]);

  useEffect(() => {
    const timer = setTimeout(() => { void load(); }, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const selectedKind = useMemo(
    () => kinds.find((kind) => kind.id === draft?.kind) ?? null,
    [draft?.kind, kinds],
  );

  function startCreate(kind: GatewayCapabilityKind) {
    const config = defaultConfigForFields(kind.configFields);
    const values: Record<string, string> = {};
    for (const field of kind.configFields) {
      values[field.key] = stringifyFieldValue(field, config[field.key]);
    }
    setDraft({ mode: 'create', id: '', kind: kind.id, label: '', values, secretValue: '' });
  }

  function startEdit(instance: RegistryInstance) {
    const kind = kinds.find((entry) => entry.id === instance.kind);
    if (!kind) {
      // The editor renders only when the instance's kind is in the registry.
      // Setting a draft without one left the operator on the list with no
      // explanation and no way to edit; say why instead.
      setError(
        `The "${instance.kind}" kind is not available from this gateway, so "${instance.label}" cannot be edited here.`,
      );
      return;
    }
    const values: Record<string, string> = {};
    for (const field of kind.configFields) {
      values[field.key] = stringifyFieldValue(field, instance.config[field.key]);
    }
    setError(null);
    setDraft({
      mode: 'edit',
      id: instance.id,
      kind: instance.kind,
      label: instance.label,
      values,
      secretValue: '',
    });
  }

  function configFromDraft(fields: GatewayCapabilityField[]): Record<string, unknown> {
    const config: Record<string, unknown> = {};
    for (const field of fields) {
      const value = parseFieldValue(field, draft?.values[field.key] ?? '');
      // An empty optional number is left out, so the Gate stores no value for it.
      if (value !== undefined) config[field.key] = value;
    }
    return config;
  }

  async function saveDraft() {
    if (!draft || !selectedKind) return;
    if (draft.mode === 'create' && !isValidInstanceId(draft.id)) {
      setError('Instance id must be lowercase alphanumeric with hyphens.');
      return;
    }
    // Refuse before anything is written: a cleared or mistyped number must not
    // reach the Gate as 0.
    for (const field of selectedKind.configFields) {
      const message = numberFieldError(field, draft.values[field.key] ?? '');
      if (message) {
        setError(message);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const config = configFromDraft(selectedKind.configFields);
      const secretField = selectedKind.configFields.find((field) => field.type === 'secret-ref');
      const refName = secretField ? String(config[secretField.key] ?? '') : '';
      const hasSecret = !!refName && !!draft.secretValue.trim();
      if (hasSecret) {
        // The Gate refuses these too, but catching them here can name the field —
        // and they must run before create/update so a refused save leaves no
        // instance behind that a retry then cannot re-create.
        if (looksLikeCredential(refName)) {
          setError(
            `"${secretField?.label ?? 'Secret ref'}" holds the secret's name, not the secret. Put the key in "Secret value" and give this field a name like "my-api-key".`,
          );
          return;
        }
        if (isProviderCredentialRef(refName)) {
          setError(
            `"${secretField?.label ?? 'Secret ref'}" cannot be "${refName}": that is a provider credential — set it with providers.auth.setApiKey on the Providers screen so the provider's adapter can read it.`,
          );
          return;
        }
        // The secret goes FIRST. An instance written before a refused secret is
        // an orphan the open draft can never fix: the retry hits "already exists".
        await gatewayRequest('registry.secrets.set', { refName, value: draft.secretValue.trim() });
      }
      if (draft.mode === 'create') {
        try {
          await gatewayRequest('registry.instances.create', {
            id: draft.id,
            kind: draft.kind,
            label: draft.label || draft.id,
            config,
          });
        } catch (caught) {
          // "already exists" is the one create refusal an update can finish, and
          // a draft left in create mode makes every retry hit it again — a dead
          // end the operator cannot leave.
          if (!/already exists/.test(errorText(caught))) throw caught;
          await gatewayRequest('registry.instances.update', {
            id: draft.id,
            label: draft.label || draft.id,
            config,
          });
        }
      } else {
        await gatewayRequest('registry.instances.update', {
          id: draft.id,
          label: draft.label || draft.id,
          config,
        });
      }
      // The instance is on the Gate from here. Close the draft BEFORE the
      // refresh: a refresh that fails must not leave an open create-mode draft,
      // because the operator's retry would then hit "already exists" for a save
      // that actually landed.
      setDraft(null);
      try {
        await refreshCapabilities();
        await load();
      } catch (caught) {
        setError(`Saved, but the capability list could not be refreshed: ${errorText(caught)}`);
      }
    } catch (caught) {
      // The instance write refused. A secret set above stays — unreferenced, and
      // overwritten by the retry — while the draft stays open so a corrected save
      // has somewhere to go.
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete(instance: RegistryInstance) {
    setDeleteCandidate(instance);
  }

  async function executeDelete() {
    if (!deleteCandidate) return;
    const id = deleteCandidate.id;
    setDeleteCandidate(null);
    setBusy(true);
    try {
      await gatewayRequest('registry.instances.delete', { id });
      await refreshCapabilities();
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error ? (
        <>
          <Text variant="caption" color="statusDisconnected" selectable>
            {error}
          </Text>
          {kinds.length === 0 && instances.length === 0 && !draft ? (
            <Button label="Retry" variant="ghost" onPress={() => void load()} />
          ) : null}
        </>
      ) : null}

      {draft && selectedKind ? (
        <>
          <SectionHead title={draft.mode === 'create' ? `Add ${selectedKind.label}` : `Edit ${draft.id}`} />
          <RowGroup>
          <View style={styles.card}>
          {draft.mode === 'create' ? (
            <TextField
              value={draft.id}
              onChangeText={(id) => setDraft({ ...draft, id })}
              placeholder="instance-id"
            />
          ) : null}
          <TextField
            value={draft.label}
            onChangeText={(label) => setDraft({ ...draft, label })}
            placeholder="Label"
          />
          {selectedKind.configFields.map((field) => (
            <View key={field.key} style={styles.field}>
              <Text variant="caption" color="secondary">
                {field.label}
                {field.required ? ' *' : ''}
                {field.type === 'enum' && field.options ? ` (${field.options.join(', ')})` : ''}
              </Text>
              <TextField
                value={draft.values[field.key] ?? ''}
                onChangeText={(text) =>
                  setDraft({ ...draft, values: { ...draft.values, [field.key]: text } })
                }
                placeholder={field.help ?? field.type}
                autoCapitalize={field.type === 'secret-ref' ? 'none' : undefined}
                autoCorrect={field.type === 'secret-ref' ? false : undefined}
                // Deliberately not secureTextEntry: this holds the secret's
                // *name*, not the secret. Masking it made it read as a
                // password field, which is how a real key ended up here — and
                // the vault then wrote that key into a filename on disk.
              />
            </View>
          ))}
          {selectedKind.configFields.some((field) => field.type === 'secret-ref') ? (
            <View style={styles.field}>
              <Text variant="caption" color="secondary">
                Secret value — the key itself. The ref field above only names it.
              </Text>
              <TextField
                value={draft.secretValue}
                onChangeText={(secretValue) => setDraft({ ...draft, secretValue })}
                placeholder="paste secret"
                secureTextEntry
              />
            </View>
          ) : null}
          <View style={styles.row}>
            <Button label="Cancel" variant="ghost" onPress={() => setDraft(null)} disabled={busy} />
            <Button label={busy ? 'Saving…' : 'Save'} onPress={() => void saveDraft()} disabled={busy} />
          </View>
          </View>
          </RowGroup>
        </>
      ) : (
        <>
          <SectionHead title="Configured" />
          <RowGroup>
            {!loaded && !error ? (
              <>
                <Skeleton width="90%" height={44} />
                <Skeleton width="76%" height={44} style={styles.gap} />
              </>
            ) : instances.length === 0 && !error ? (
              <Text variant="caption" color="secondary" style={styles.line}>
                No instances yet.
              </Text>
            ) : instances.length === 0 ? null : (
              instances.map((instance) => (
                <View key={instance.id} style={styles.instanceRow}>
                  <Pressable onPress={() => startEdit(instance)} style={styles.instanceCopy}>
                    <Text>{instance.label}</Text>
                    <Text variant="caption" color="secondary">
                      {instance.kind} · {instance.id}
                    </Text>
                  </Pressable>
                  <Button label="Delete" variant="ghost" size="sm" style={styles.delete} accessibilityHint="Opens a confirmation, then removes this instance from the Gate." onPress={() => confirmDelete(instance)} />
                </View>
              ))
            )}
          </RowGroup>

          <SectionHead title="Add" />
          <RowGroup>
            {!loaded && !error ? (
              <>
                <Skeleton width="90%" height={44} />
                <Skeleton width="76%" height={44} style={styles.gap} />
              </>
            ) : kinds.length === 0 ? (
              <Text variant="caption" color="secondary" style={styles.line}>
                {error ? 'Capability kinds unavailable.' : 'No capability kinds to add.'}
              </Text>
            ) : (
              kinds.map((kind) => (
                <RowGroupRow
                  key={kind.id}
                  title={`Add ${kind.label}`}
                  icon={{ ios: 'plus', android: 'add', web: 'add' }}
                  onPress={() => startCreate(kind)}
                />
              ))
            )}
          </RowGroup>
        </>
      )}

      <ConfirmSheet
        visible={deleteCandidate !== null}
        title="Delete capability?"
        message={`${deleteCandidate?.label ?? 'This instance'} (${deleteCandidate?.id ?? ''}) will be removed from the Gate.`}
        confirmLabel="Delete"
        danger
        onCancel={() => setDeleteCandidate(null)}
        onConfirm={executeDelete}
      />
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: Spacing.two,
    paddingHorizontal: 14,
    paddingVertical: Spacing.two,
  },
  field: {
    gap: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: Spacing.two,
  },
  instanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 52,
    paddingHorizontal: 14,
  },
  instanceCopy: {
    flex: 1,
    minHeight: 44,
    justifyContent: 'center',
  },
  gap: { marginTop: Spacing.two },
  delete: { minHeight: 44 },
  line: { paddingHorizontal: 14, paddingVertical: Spacing.two },
});
