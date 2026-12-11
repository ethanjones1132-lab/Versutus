/**
 * A live OAuth attempt is followed by polling `providers.auth.attempt.get`.
 * A transient Gate failure used to keep that poll running forever. The section
 * now backs off per consecutive failure, stops at a finite bound in a named
 * recovery state, and starts again only when the operator taps Retry. A read
 * that succeeds resets the backoff, and completion/expiry/unsupported Gates
 * keep their existing stop behaviour.
 */
jest.mock('@/context/gateway-provider', () => ({ useGateway: () => mockGateway }));
jest.mock(
  '@/components/ui',
  () =>
    new Proxy(
      {},
      {
        get: (_target, key) => (typeof key === 'string' && key !== '__esModule' ? key : undefined),
      },
    ),
);
jest.mock('@/constants/tokens', () => ({ Spacing: { half: 2, two: 8, three: 12, four: 16 } }));
jest.mock('@/components/gateway/provider-card', () => ({ ProviderCard: 'ProviderCard' }));
jest.mock('@/components/gateway/provider-key-sheet', () => ({ ProviderKeySheet: 'ProviderKeySheet' }));
jest.mock('@/components/gateway/provider-registration-form', () => ({
  ProviderRegistrationForm: 'ProviderRegistrationForm',
}));
jest.mock('@/components/gateway/oauth-progress-sheet', () => ({ OauthProgressSheet: 'OauthProgressSheet' }));

import { createElement, type ElementType } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { ProvidersSection } from '@/components/gateway/providers-section';
import {
  OAUTH_ATTEMPT_MAX_POLL_FAILURES,
  OAUTH_ATTEMPT_POLL_MS,
  oauthAttemptPollDelay,
} from '@/lib/gateway/provider-oauth';

const CARD = 'ProviderCard' as ElementType;
const SHEET = 'OauthProgressSheet' as ElementType;

const ANTHROPIC = { id: 'anthropic-main', label: 'Anthropic', readiness: { state: 'unconfigured' } };

type AttemptBehaviour = 'live' | 'fail' | 'unknown' | 'expired' | 'unsupported';

const mockGateway: { status: string; gatewayRequest: jest.Mock; retryAutoConnect: jest.Mock } = {
  status: 'connected',
  gatewayRequest: jest.fn(),
  retryAutoConnect: jest.fn(),
};

let renderer: ReactTestRenderer | null = null;
let attemptBehaviour: AttemptBehaviour = 'live';
let attemptReads = 0;

function callsTo(method: string): number {
  return mockGateway.gatewayRequest.mock.calls.filter(([called]) => called === method).length;
}

function answerGateway(): void {
  attemptReads = 0;
  mockGateway.gatewayRequest.mockImplementation(async (method: string) => {
    switch (method) {
      case 'providers.list':
        return { providers: [ANTHROPIC] };
      case 'providers.profiles.list':
        return { profiles: [] };
      case 'providers.auth.begin':
        return { attemptId: 'attempt-1', authorizationUrl: 'https://vendor.example/authorize' };
      case 'providers.auth.attempt.get':
        attemptReads += 1;
        if (attemptBehaviour === 'fail') throw new Error('Gate dropped the attempt read');
        if (attemptBehaviour === 'unknown') throw new Error('unknown attempt');
        if (attemptBehaviour === 'unsupported') {
          throw new Error('Unknown method "providers.auth.attempt.get"');
        }
        return {
          id: 'attempt-1',
          providerId: ANTHROPIC.id,
          expiresAt: attemptBehaviour === 'expired' ? Date.now() - 1 : Date.now() + 60_000,
        };
      default:
        return {};
    }
  });
}

async function flush(ms = 1): Promise<void> {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

/** Let the section's promise chains (load, begin, poll) settle without advancing time. */
async function settle(rounds = 4): Promise<void> {
  for (let round = 0; round < rounds; round += 1) await flush(0);
}

function find(type: ElementType): ReactTestInstance {
  const found = renderer!.root.findAllByType(type);
  if (found.length === 0) throw new Error(`${String(type)} is not on screen`);
  return found[0];
}

function sheet(): { message: string; onRetry?: () => void } {
  return find(SHEET).props as { message: string; onRetry?: () => void };
}

async function mount(): Promise<void> {
  await act(async () => {
    renderer = create(createElement(ProvidersSection));
  });
  await settle();
}

/** Tap Authorize on the one provider card and let the begin answer start the poll. */
async function authorize(): Promise<void> {
  await act(async () => {
    (find(CARD).props as { onAuthorize: () => void }).onAuthorize();
  });
  await settle();
}

/** Advance through every backoff step the bound allows. */
async function exhaustFailures(): Promise<void> {
  for (let failures = 1; failures < OAUTH_ATTEMPT_MAX_POLL_FAILURES; failures += 1) {
    await flush(oauthAttemptPollDelay(failures));
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  mockGateway.status = 'connected';
  mockGateway.gatewayRequest = jest.fn();
  mockGateway.retryAutoConnect = jest.fn();
  attemptBehaviour = 'live';
  answerGateway();
});

afterEach(async () => {
  if (renderer) {
    const doomed = renderer;
    renderer = null;
    await act(async () => {
      doomed.unmount();
    });
  }
  jest.clearAllTimers();
  jest.useRealTimers();
});

describe('OAuth attempt polling under transient failures', () => {
  test('a live attempt is read again on the shared interval', async () => {
    await mount();
    await authorize();
    expect(attemptReads).toBe(1);

    await flush(OAUTH_ATTEMPT_POLL_MS - 1);
    expect(attemptReads).toBe(1);
    await flush(1);
    expect(attemptReads).toBe(2);
    expect(sheet().message).toBe('Continue authorization in the desktop browser.');
    expect(sheet().onRetry).toBeUndefined();
  });

  test('repeated failures back off, then stop at the bound with a recovery state', async () => {
    attemptBehaviour = 'fail';
    await mount();
    await authorize();
    expect(attemptReads).toBe(1);

    await exhaustFailures();
    expect(attemptReads).toBe(OAUTH_ATTEMPT_MAX_POLL_FAILURES);

    const paused = sheet();
    expect(paused.message).toBe('Could not check authorization. Retry to keep waiting.');
    expect(typeof paused.onRetry).toBe('function');

    // No timer keeps polling once the bound is hit.
    await flush(60 * 60_000);
    expect(attemptReads).toBe(OAUTH_ATTEMPT_MAX_POLL_FAILURES);
  });

  test('Retry starts a fresh poll and a later success clears the recovery state', async () => {
    attemptBehaviour = 'fail';
    await mount();
    await authorize();
    await exhaustFailures();
    const readsAtBound = attemptReads;

    attemptBehaviour = 'live';
    await act(async () => {
      sheet().onRetry?.();
    });
    await settle();

    expect(attemptReads).toBe(readsAtBound + 1);
    expect(sheet().message).toBe('Continue authorization in the desktop browser.');
    expect(sheet().onRetry).toBeUndefined();

    // The reset poll keeps running on the shared interval.
    await flush(OAUTH_ATTEMPT_POLL_MS);
    expect(attemptReads).toBe(readsAtBound + 2);
  });

  test('a successful read resets the backoff instead of staying slow', async () => {
    attemptBehaviour = 'fail';
    await mount();
    await authorize();
    expect(attemptReads).toBe(1);

    await flush(oauthAttemptPollDelay(1));
    expect(attemptReads).toBe(2);

    attemptBehaviour = 'live';
    await flush(oauthAttemptPollDelay(2));
    expect(attemptReads).toBe(3);

    // After a success the next read is due on the base interval, not the
    // doubled delay the second failure had scheduled.
    await flush(OAUTH_ATTEMPT_POLL_MS - 1);
    expect(attemptReads).toBe(3);
    await flush(1);
    expect(attemptReads).toBe(4);
  });
});

describe('OAuth attempt polling terminal outcomes', () => {
  test('a consumed attempt names the finish, reloads, and stops without Retry', async () => {
    attemptBehaviour = 'unknown';
    await mount();
    const listsBefore = callsTo('providers.list');
    await authorize();

    expect(sheet().message).toBe('Authorization finished. Providers reloaded.');
    expect(sheet().onRetry).toBeUndefined();
    expect(callsTo('providers.list')).toBeGreaterThan(listsBefore);

    const readsAtFinish = attemptReads;
    await flush(60 * 60_000);
    expect(attemptReads).toBe(readsAtFinish);
  });

  test('an expired attempt names the expiry and stops without Retry', async () => {
    attemptBehaviour = 'expired';
    await mount();
    await authorize();

    expect(sheet().message).toBe('Authorization expired before it completed. Try again.');
    expect(sheet().onRetry).toBeUndefined();

    const readsAtExpiry = attemptReads;
    await flush(60 * 60_000);
    expect(attemptReads).toBe(readsAtExpiry);
  });

  test('an unsupported Gate stops quietly, keeping the fire-and-forget copy', async () => {
    attemptBehaviour = 'unsupported';
    await mount();
    await authorize();

    expect(sheet().message).toBe('Continue authorization in the desktop browser.');
    expect(sheet().onRetry).toBeUndefined();

    const readsBeforeStop = attemptReads;
    await flush(60 * 60_000);
    expect(attemptReads).toBe(readsBeforeStop);
  });
});
