import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FormSheet } from '@/components/gateway/form-sheet';
import { KindChoice } from '@/components/gateway/kind-choice';
import { Text, TextField } from '@/components/ui';
import type { CreateProviderInput } from '@/lib/gateway/provider-client';
import type { ProviderProfile } from '@/lib/gateway/provider-types';

/**
 * Register a provider from the phone. The profile choice supplies the vendor
 * shape (protocol, base URL, auth headers), so the operator supplies only an id
 * and — optionally — a self-hosted base URL. Everything else is assembled by
 * `buildProviderRegistration`, not typed into JSON on the desktop.
 */
export function ProviderRegistrationForm({
  profiles,
  onSubmit,
  onCancel,
  busy,
  failure,
}: {
  profiles: ProviderProfile[];
  onSubmit: (input: CreateProviderInput) => void;
  onCancel: () => void;
  busy?: boolean;
  /** Why the Gate refused the last try. */
  failure?: string | null;
}) {
  const [profileId, setProfileId] = useState<string | null>(null);
  const [id, setId] = useState('');
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');

  const profile = profiles.find((item) => item.id === profileId) ?? null;

  /** Prefill from the chosen profile so the common case is a single field. */
  function chooseProfile(next: ProviderProfile) {
    setProfileId(next.id);
    setBaseUrl(next.defaultBaseUrl ?? '');
    setId((current) => current || next.id);
    setLabel((current) => current || next.label);
  }

  const idIsValid = /^[a-z0-9][a-z0-9-]*$/.test(id);
  const canSubmit = !!profile && idIsValid && !!baseUrl.trim() && !busy;

  return (
    <FormSheet
      title="Add a provider"
      dirty={profile !== null}
      action={busy ? 'Registering…' : 'Add provider'}
      disabled={!canSubmit}
      busy={busy}
      failure={failure}
      onSubmit={() => {
        if (profile && canSubmit) onSubmit({ id, label, profile, baseUrl });
      }}
      onClose={onCancel}>
      {profiles.length === 0 ? (
        <Text variant="caption">
          This Gate advertises no provider profiles. Update the Gate to register providers from here.
        </Text>
      ) : (
        <>
          <Text variant="caption">Which service?</Text>
          <KindChoice
            options={profiles.map((item) => ({ key: item.id, label: item.label }))}
            selected={profileId ? [profileId] : []}
            onPress={(key) => {
              const next = profiles.find((item) => item.id === key);
              if (next) chooseProfile(next);
            }}
          />

          {profile ? (
            <>
              <Text variant="caption">Id — lowercase letters, numbers and hyphens</Text>
              <TextField
                value={id}
                onChangeText={setId}
                placeholder="nvidia"
                validationState={id.length === 0 ? 'default' : idIsValid ? 'valid' : 'invalid'}
              />
              <Text variant="caption">Display name</Text>
              <TextField value={label} onChangeText={setLabel} placeholder={profile.label} />
              <Text variant="caption">Base URL — change only for a self-hosted endpoint</Text>
              <TextField value={baseUrl} onChangeText={setBaseUrl} placeholder={profile.defaultBaseUrl} />
              <Text variant="caption">
                You&apos;ll add the API key next. It goes straight into the Gate vault.
              </Text>
            </>
          ) : null}
        </>
      )}
    </FormSheet>
  );
}
