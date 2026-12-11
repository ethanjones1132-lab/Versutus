import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { DemoGatewayProvider } from '@/context/demo-gateway-provider';
import { useGateway, type GatewayContextValue } from '@/context/gateway-provider';
import {
  EMPTY_SKILLS,
  applySkillsRead,
  skillsListCopy,
  skillsReadFromUnknown,
} from '@/lib/gateway/skills';

// VS-208: the public showcase answered `skills.list` with `{}`. `skills.ts`
// reads a bare object as a FAILED read (never an empty catalogue), so the Bot
// Chat Skills pane said "Skills could not be read." instead of listing rows.
// The demo must answer like a Gate — `{ object: 'list', data: [...] }` — while
// every method it has not implemented keeps answering `{}`.

jest.mock('@/lib/bot-avatar', () => ({ registerCrestFleet: jest.fn() }));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

type Request = GatewayContextValue['gatewayRequest'];

const captured: { gatewayRequest?: Request } = {};

function recordContext(gateway: GatewayContextValue): null {
  captured.gatewayRequest = gateway.gatewayRequest;
  return null;
}

function Capture(): null {
  return recordContext(useGateway());
}

let renderer: TestRenderer.ReactTestRenderer | null = null;

async function mount(): Promise<Request> {
  await act(async () => {
    renderer = TestRenderer.create(
      <DemoGatewayProvider>
        <Capture />
      </DemoGatewayProvider>,
    );
  });
  if (!captured.gatewayRequest) throw new Error('the demo provider has not mounted');
  return captured.gatewayRequest;
}

afterEach(async () => {
  if (renderer) {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
  }
  delete captured.gatewayRequest;
});

describe('the showcase Gate answers skills.list', () => {
  test('with the Gate list envelope, which parses into at least one skill row', async () => {
    const gatewayRequest = await mount();
    const payload = await gatewayRequest<{ object?: string; data?: unknown }>('skills.list');

    // The same envelope a real Gate sends for GET /v1/skills, so the pane's
    // parser sees a list rather than a junk object.
    expect(payload.object).toBe('list');
    expect(Array.isArray(payload.data)).toBe(true);

    const read = skillsReadFromUnknown(payload);
    expect(read.ok).toBe(true);
    if (!read.ok) throw new Error('unreachable: skills.list must parse');
    // Reverting the demo answer to `{}` flips this read to `{ ok: false }`,
    // which is exactly the failure the pane showed instead of rows.
    expect(read.skills.length).toBeGreaterThan(0);
    for (const skill of read.skills) {
      expect(skill.name.length).toBeGreaterThan(0);
      expect(typeof skill.description).toBe('string');
    }
    // The pane's own copy: a successful read has nothing to apologise for.
    expect(skillsListCopy(applySkillsRead(EMPTY_SKILLS, read))).toBeUndefined();
  });

  test('while a method the demo has not implemented still answers {} and parses as a failed read', async () => {
    const gatewayRequest = await mount();

    // Nothing answers plugins.list on the showcase, so it keeps its `{}`.
    const unimplemented = await gatewayRequest('plugins.list');
    expect(unimplemented).toEqual({});
    // `{}` is a failed read, never an empty catalogue: this is the exact state
    // the showcase used to show for skills.
    const read = skillsReadFromUnknown(unimplemented);
    expect(read).toEqual({ ok: false });
    expect(skillsListCopy(applySkillsRead(EMPTY_SKILLS, read))).toBe('Skills could not be read.');
  });
});
