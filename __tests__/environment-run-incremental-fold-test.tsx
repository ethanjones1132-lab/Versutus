// ─── A streamed frame folds one event, not the whole log ─────────────────────
// `EnvironmentRunLauncher` kept its event log in state and recomputed the view
// with `environmentRunView(events)` on every render. A chatty CLI run therefore
// copied the event array, re-reduced every kept event and rebuilt the whole
// reply string once per frame — quadratic in both frame count and reply length,
// which stalled the sheet for seconds. The fold is now incremental: each frame
// is reduced into the running view, and only a full window drops its oldest
// contribution. This pins that `environmentRunView` is no longer called on the
// live path at all.

import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { EnvironmentRunLauncher } from '@/components/gateway/environment-run-launcher';
import type { createEnvironmentClient } from '@/lib/gateway/environment-client';
import { environmentRunView } from '@/lib/gateway/environment-run-view';
import type { EnvironmentRunEvent, EnvironmentSnapshot } from '@/lib/gateway/environment-types';

jest.mock('@/components/ui', () => ({
  BaseSheet: 'BaseSheet',
  Badge: 'Badge',
  Button: 'Button',
  Chip: 'Chip',
  ListRow: 'ListRow',
  Text: 'Text',
  TextField: 'TextField',
}));

jest.mock('react-native-reanimated', () => ({
  Easing: {
    bezier: () => (value: number) => value,
    elastic: () => (value: number) => value,
  },
}));

// Wrap the full-log fold so the test can count how often the live path reaches
// for it; the incremental primitive and everything else stay real.
jest.mock('@/lib/gateway/environment-run-view', () => {
  const actual = jest.requireActual('@/lib/gateway/environment-run-view');
  return { ...actual, environmentRunView: jest.fn(actual.environmentRunView) };
});

type Client = ReturnType<typeof createEnvironmentClient>;

function environment(id: string): EnvironmentSnapshot {
  return {
    id,
    label: id,
    adapterId: 'hermes',
    enabled: true,
    providerRefs: [],
    state: 'ready',
    executable: { path: '/usr/bin/hermes' },
    protocolPreference: ['acp'],
    workspacePolicy: { defaultRoot: '/tmp', defaultSandbox: 'read_only' },
    lifecycle: { startup: 'on_demand', maxConcurrentRuns: 1 },
  } as EnvironmentSnapshot;
}

let sequence = 0;
function output(text: string): EnvironmentRunEvent {
  sequence += 1;
  return { runId: 'run-1', sequence, timestamp: '2026-09-13T00:00:00.000Z', type: 'run.output', payload: { text } };
}

/** A stream the test holds open and pushes frames through by hand. */
function harness() {
  const calls: { onEvent: (event: EnvironmentRunEvent) => void }[] = [];
  const streamRun = jest.fn(
    async (
      _envId: string,
      _runId: string,
      onEvent: (event: EnvironmentRunEvent) => void,
    ) => {
      calls.push({ onEvent });
    },
  );
  const client = {
    streamRun,
    listRuns: jest.fn(async () => [] as unknown[]),
    listCommands: jest.fn(async () => ({})),
    startRun: jest.fn(async () => ({ runId: 'run-1' })),
    cancelRun: jest.fn(async () => undefined),
    approveRun: jest.fn(async () => undefined),
  };
  return { calls, client };
}

let renderer: ReactTestRenderer;

async function press(label: string): Promise<void> {
  const button = renderer.root
    .findAll((node) => typeof node.type === 'string')
    .find((node) => node.props?.label === label);
  expect(button).toBeDefined();
  await act(async () => {
    button?.props.onPress();
  });
}

async function typePrompt(text: string): Promise<void> {
  const field = renderer.root
    .findAll((node) => typeof node.type === 'string' && node.props?.onChangeText)
    .find((node) => node.props?.placeholder === 'What should it do?');
  expect(field).toBeDefined();
  await act(async () => {
    field?.props.onChangeText(text);
  });
}

afterEach(async () => {
  if (renderer) {
    const doomed = renderer;
    renderer = undefined as unknown as ReactTestRenderer;
    await act(async () => {
      doomed.unmount();
    });
  }
  jest.clearAllMocks();
});

test('a streamed frame does not re-fold the whole log', async () => {
  const run = harness();
  await act(async () => {
    renderer = create(
      createElement(EnvironmentRunLauncher, {
        environment: environment('alpha'),
        client: run.client as unknown as Client,
        visible: true,
        onClose: jest.fn(),
      }),
    );
  });

  await typePrompt('go');
  await press('Start run');
  expect(run.calls).toHaveLength(1);

  // Clear the setup renders; only the live path is being measured now.
  jest.mocked(environmentRunView).mockClear();

  for (let index = 0; index < 40; index += 1) {
    await act(async () => {
      run.calls[0].onEvent(output(`chunk-${index}`));
    });
  }

  // Before the fix every frame re-ran the whole fold; now the reply is built
  // one event at a time and the full-log fold is not on the live path at all.
  expect(jest.mocked(environmentRunView)).toHaveBeenCalledTimes(0);
});
