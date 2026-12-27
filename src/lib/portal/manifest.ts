// ─── Open Gateway Manifest (/.well-known/gateway.json) ────────────
// The universal contract that makes custom gates first-class citizens
// of the portal. See docs/portal-architecture.md §2.

import { withHostLookupRetry } from '@/lib/gateway/host-lookup';

export const GATEWAY_MANIFEST_PATH = '/.well-known/gateway.json';
export const GATEWAY_MANIFEST_SPEC = 'versutus-gateway/v1';

export type GatewayManifestAuth = {
  /** How the gate answers access requests. */
  schemes: ('bearer' | 'challenge-response' | 'none' | string)[];
  /** Optional universal access-request endpoint (see portal/access.ts). */
  grantPath?: string;
  /** Optional challenge endpoint for challenge-response schemes. */
  challengePath?: string;
};

export type GatewayManifestProvider = {
  id: string;
  label: string;
  basePath: string;
  models: string[];
  capabilities: { chat?: boolean; streaming?: boolean; [key: string]: boolean | undefined };
  /**
   * The Gate's verdict on the provider, when it advertises one. `auth.state:
   * 'missing'` and a `readiness` that is `disabled` or reports missing
   * credentials mean the provider cannot answer, and its `models` are empty.
   */
  auth?: { state?: string };
  readiness?: { state?: string; code?: string };
};

function isGatewayManifestProvider(value: unknown): value is GatewayManifestProvider {
  if (!value || typeof value !== 'object') return false;
  const raw = value as Record<string, unknown>;
  return (
    typeof raw.id === 'string' &&
    raw.id.length > 0 &&
    typeof raw.label === 'string' &&
    typeof raw.basePath === 'string' &&
    raw.basePath.length > 0 &&
    Array.isArray(raw.models) &&
    raw.models.every((m) => typeof m === 'string') &&
    typeof raw.capabilities === 'object' &&
    raw.capabilities !== null
  );
}

export type GatewayCapabilityField = {
  key: string;
  label: string;
  type: 'string' | 'string-list' | 'number' | 'boolean' | 'enum' | 'secret-ref';
  required?: boolean;
  options?: string[];
  default?: unknown;
  help?: string;
};

export type GatewayCapabilityKind = {
  id: string;
  label: string;
  family: string;
  configFields: GatewayCapabilityField[];
};

export type GatewayCapabilityCommand = {
  slash: string;
  description: string;
  method: string;
  danger: 'safe' | 'write' | 'destructive';
  params?: Record<string, unknown>;
};

export type GatewayCapabilityInstance = {
  id: string;
  kind: string;
  label: string;
  family: string;
  manifestEntry?: Record<string, unknown>;
  commands?: GatewayCapabilityCommand[];
};

function isGatewayCapabilityKind(value: unknown): value is GatewayCapabilityKind {
  if (!value || typeof value !== 'object') return false;
  const raw = value as Record<string, unknown>;
  return (
    typeof raw.id === 'string' &&
    raw.id.length > 0 &&
    typeof raw.label === 'string' &&
    typeof raw.family === 'string' &&
    raw.family.length > 0 &&
    Array.isArray(raw.configFields)
  );
}

function isGatewayCapabilityInstance(value: unknown): value is GatewayCapabilityInstance {
  if (!value || typeof value !== 'object') return false;
  const raw = value as Record<string, unknown>;
  return (
    typeof raw.id === 'string' &&
    raw.id.length > 0 &&
    typeof raw.kind === 'string' &&
    raw.kind.length > 0 &&
    typeof raw.label === 'string' &&
    typeof raw.family === 'string' &&
    raw.family.length > 0
  );
}

function isGatewayCapabilityCommand(value: unknown): value is GatewayCapabilityCommand {
  if (!value || typeof value !== 'object') return false;
  const raw = value as Record<string, unknown>;
  return (
    typeof raw.slash === 'string' &&
    raw.slash.startsWith('/') &&
    typeof raw.method === 'string' &&
    raw.method.length > 0 &&
    typeof raw.description === 'string' &&
    (raw.danger === 'safe' || raw.danger === 'write' || raw.danger === 'destructive')
  );
}

/**
 * A native environment the gate can hold a conversation through — it owns that
 * platform's own sessions, models, tools and approvals.
 */
export type GatewayBackend = {
  id: string;
  label: string;
  kind: 'environment';
  adapterId?: string;
  tool?: string;
  capabilities?: string[];
  workspaceRoot?: string;
  /** Lifecycle state from the Gate's last probe — not a live guarantee. */
  state?: string;
  cliVersion?: string;
};

export type GatewayManifest = {
  manifest: string;
  /** 'hermes' | 'openclaw' | custom kind id (any other string → 'custom'). */
  kind: string;
  name?: string;
  version?: string;
  vendor?: string;
  /** The Gate recognizes marked chat sends and enforces D3, including refusal. */
  voiceTurnPolicy?: 'per-tool-tap-v1';
  auth?: GatewayManifestAuth;
  transport?: {
    primary?: 'http' | 'ws';
    /** WS path when primary transport is 'ws' (e.g. '/openclaw'). */
    basePath?: string;
    /** Tailnet IPv4s this Gate advertises so a DNS blip is not fatal. */
    ipv4?: string[];
  };
  capabilities?: {
    chat?: boolean;
    runs?: boolean;
    terminal?: boolean;
    sessions?: boolean;
    models?: boolean;
    approvals?: boolean;
    [key: string]: boolean | undefined;
  };
  endpoints?: Record<string, string>;
  backends?: GatewayBackend[];
  providers?: GatewayManifestProvider[];
  capabilityKinds?: GatewayCapabilityKind[];
  capabilityInstances?: GatewayCapabilityInstance[];
  /**
   * Every RPC method name this gate's `/v1/capabilities/rpc` will answer,
   * recomputed whenever the capability registry reloads. Absent on gateways
   * that cannot report one — which means "unknown", not "none".
   */
  rpcMethods?: string[];
};

export function isGatewayManifest(value: unknown): value is GatewayManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  if (typeof raw.manifest !== 'string' || !raw.manifest.startsWith('versutus-gateway/')) return false;
  if (typeof raw.kind !== 'string' || !raw.kind.trim()) return false;
  return true;
}

export function manifestKindLabel(manifest: GatewayManifest): string {
  const kind = manifest.kind.trim().toLowerCase();
  if (kind === 'hermes') return 'Hermes';
  if (kind === 'openclaw') return 'OpenClaw';
  if (!kind) return 'Custom gateway';
  const raw = manifest.kind.trim();
  const short = raw.length <= 24 ? raw : `${raw.slice(0, 24)}…`;
  return `Custom — ${short}`;
}

export function manifestAuthSchemes(manifest: GatewayManifest): string[] {
  const schemes = manifest.auth?.schemes;
  if (!Array.isArray(schemes)) return [];
  return [...new Set(schemes.filter((item): item is string => typeof item === 'string' && !!item.trim()))];
}

export function manifestRequiresToken(manifest: GatewayManifest): boolean {
  const schemes = manifestAuthSchemes(manifest);
  if (schemes.length === 0) return false;
  return schemes.includes('bearer') || schemes.includes('challenge-response');
}

export function manifestCapabilityList(manifest: GatewayManifest): string[] {
  const caps = manifest.capabilities;
  if (!caps || typeof caps !== 'object') return [];
  return Object.entries(caps)
    .filter(([, enabled]) => enabled === true)
    .map(([name]) => name);
}

/**
 * Every well-formed provider a gate advertises. A malformed entry is dropped,
 * not thrown — one bad entry in an otherwise valid manifest shouldn't take
 * down identification for every other provider.
 */
export function manifestProviders(manifest: GatewayManifest): GatewayManifestProvider[] {
  if (!Array.isArray(manifest.providers)) return [];
  return manifest.providers.filter(isGatewayManifestProvider);
}

/**
 * Every well-formed capability kind a gate advertises. A malformed entry is
 * dropped, not thrown — same discipline as manifestProviders().
 */
export function manifestCapabilityKinds(manifest: GatewayManifest): GatewayCapabilityKind[] {
  if (!Array.isArray(manifest.capabilityKinds)) return [];
  return manifest.capabilityKinds.filter(isGatewayCapabilityKind);
}

/** Every well-formed configured capability instance a gate advertises. */
export function manifestCapabilityInstances(manifest: GatewayManifest): GatewayCapabilityInstance[] {
  if (!Array.isArray(manifest.capabilityInstances)) return [];
  return manifest.capabilityInstances.filter(isGatewayCapabilityInstance);
}

/**
 * Every well-formed command a gate's instances contribute, flattened across
 * instances. A malformed command is dropped so it can never reach the palette
 * as an entry that could only fail.
 */
export function manifestDynamicCommands(manifest: GatewayManifest): GatewayCapabilityCommand[] {
  return manifestCapabilityInstances(manifest).flatMap((instance) =>
    Array.isArray(instance.commands) ? instance.commands.filter(isGatewayCapabilityCommand) : [],
  );
}

/**
 * Fetch and validate an Open Gateway Manifest. Resolves null when the
 * gateway does not serve one (the caller falls back to fingerprinting).
 */
export async function fetchGatewayManifest(
  baseUrl: string,
  timeoutMs = 10_000,
): Promise<GatewayManifest | null> {
  try {
    return await fetchGatewayManifestRaw(baseUrl, timeoutMs);
  } catch {
    return null;
  }
}

/**
 * Fetch the manifest with the same DNS fallback ordinary Gate requests use:
 * a host lookup miss on the hostname is retried over the advertised IPv4s
 * (http only — an https base keeps its hostname for TLS checks), and every
 * other outcome resolves null exactly like the bare fetch. Used by the
 * manifest refresh on an already-saved hostname, where a MagicDNS blip must
 * not erase the last known manifest'ed identity.
 */
export async function fetchGatewayManifestWithLookupRetry(
  baseUrl: string,
  alternateIpv4: string[],
  timeoutMs = 10_000,
  signal?: AbortSignal,
): Promise<GatewayManifest | null> {
  try {
    return await withHostLookupRetry(
      baseUrl,
      alternateIpv4,
      (candidateBase) => fetchGatewayManifestRaw(candidateBase, timeoutMs, signal),
      signal,
    );
  } catch {
    return null;
  }
}

/**
 * Single manifest attempt. Returns null only when the gateway answered but
 * did not serve a well-formed manifest; network failures propagate so a
 * caller can classify a lookup miss and retry over an advertised IPv4.
 */
async function fetchGatewayManifestRaw(
  baseUrl: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<GatewayManifest | null> {
  const controller = new AbortController();
  // A superseding refresh aborts `signal`; wire it into the per-attempt
  // controller so an in-flight fetch stops instead of holding the link until
  // its own timeout.
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) throw new Error('Manifest read aborted');
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `${baseUrl.replace(/\/+$/, '')}${GATEWAY_MANIFEST_PATH}`;
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const text = await response.text();
    try {
      const parsed: unknown = JSON.parse(text);
      return isGatewayManifest(parsed) ? parsed : null;
    } catch {
      return null;
    }
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}
