import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

import { DemoGatewayProvider } from '@/context/demo-gateway-provider';
import { useGateway, type GatewayContextValue } from '@/context/gateway-provider';

// Round-5 scan, the showcase fleet's group rooms: each group mutator must answer
// with the room it was called on. The shipped fleet has one room, so the
// first-room fallback hides the bug; this file adds a second room to show it.
// It also pins the round reply: a current member of the room sent to answers,
// and the words follow the submitted text instead of one fixed aria line.

jest.mock('@/lib/bot-avatar', () => ({ registerCrestFleet: jest.fn() }));

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('@/lib/demo/showcase-fleet', () => {
  const actual = jest.requireActual<typeof import('@/lib/demo/showcase-fleet')>('@/lib/demo/showcase-fleet');
  return {
    ...actual,
    SHOWCASE_GROUPS: [
      ...actual.SHOWCASE_GROUPS,
      { id: 'ship-crew', name: 'Ship Crew', memberIds: ['forge', 'ledger'] },
      // A room with a single member no other room shares, so a hardcoded reply
      // attribution (aria, forge or ledger) cannot pass this roster.
      { id: 'solo-muse', name: 'Solo Muse', memberIds: ['muse'] },
    ],
  };
});

const captured: { botGroups?: GatewayContextValue['botGroups'] } = {};

function recordContexts(gateway: GatewayContextValue): null {
  captured.botGroups = gateway.botGroups;
  return null;
}

function Capture(): null {
  return recordContexts(useGateway());
}

let renderer: TestRenderer.ReactTestRenderer | null = null;

async function mount(): Promise<GatewayContextValue['botGroups']> {
  await act(async () => {
    renderer = TestRenderer.create(
      <DemoGatewayProvider>
        <Capture />
      </DemoGatewayProvider>,
    );
  });
  if (!captured.botGroups) throw new Error('the demo provider has not mounted');
  return captured.botGroups;
}

afterEach(async () => {
  if (renderer) {
    await act(async () => {
      renderer?.unmount();
    });
    renderer = null;
  }
  delete captured.botGroups;
});

describe('a group mutator answers for the room it was called on', () => {
  test('rename returns the second room with its own roster and the new name', async () => {
    const groups = await mount();
    await expect(groups.rename('ship-crew', 'Ship Crew 2')).resolves.toEqual({
      id: 'ship-crew',
      name: 'Ship Crew 2',
      memberIds: ['forge', 'ledger'],
    });
  });

  test('addMembers appends to the second room and skips a member already in it', async () => {
    const groups = await mount();
    await expect(groups.addMembers('ship-crew', ['aria', 'forge'])).resolves.toEqual({
      id: 'ship-crew',
      name: 'Ship Crew',
      memberIds: ['forge', 'ledger', 'aria'],
    });
  });

  test('leave removes the named member from the second room only', async () => {
    const groups = await mount();
    await expect(groups.leave('ship-crew', 'forge')).resolves.toEqual({
      id: 'ship-crew',
      name: 'Ship Crew',
      memberIds: ['ledger'],
    });
  });

  test('the first room still answers with its own roster', async () => {
    const groups = await mount();
    await expect(groups.leave('launch-council', 'aria')).resolves.toEqual({
      id: 'launch-council',
      name: 'Launch Council',
      memberIds: ['forge', 'ledger'],
    });
  });
});

describe('a group round is answered by a current member', () => {
  test('attributes the reply to a member of the room sent to, not always aria', async () => {
    const groups = await mount();
    const round = await groups.send('solo-muse', { text: 'Draft the launch note.' });
    expect(round.replies).toHaveLength(1);
    // Solo Muse's roster is the only place muse appears; a reply attributed to
    // aria, forge or ledger is not a current member here.
    expect(round.replies[0].botId).toBe('muse');
  });

  test('responds to the submitted text instead of the fixed aria line', async () => {
    const groups = await mount();
    const first = await groups.send('ship-crew', { text: 'Draft the launch note.' });
    const second = await groups.send('ship-crew', { text: 'Check the budget overage.' });

    expect(first.replies[0].text).not.toBe('Noted — I will fold that into the 9:00 note.');
    expect(first.replies[0].text).toContain('Draft the launch note.');
    expect(second.replies[0].text).toContain('Check the budget overage.');
    expect(first.replies[0].text).not.toBe(second.replies[0].text);
    // The speaker keeps coming from the room's own roster.
    expect(['forge', 'ledger']).toContain(first.replies[0].botId);
    expect(['forge', 'ledger']).toContain(second.replies[0].botId);
  });

  test('a mention names the speaker only when it is a current member', async () => {
    const groups = await mount();
    const mentioned = await groups.send('launch-council', {
      text: 'Walk me through the spend.',
      mentionedIds: ['ledger'],
    });
    expect(mentioned.replies[0].botId).toBe('ledger');
    expect(mentioned.replies[0].text).toContain('Walk me through the spend.');

    // aria belongs to another room, so she cannot answer for Ship Crew.
    const outsider = await groups.send('ship-crew', {
      text: 'Walk me through the spend.',
      mentionedIds: ['aria'],
    });
    expect(['forge', 'ledger']).toContain(outsider.replies[0].botId);
  });
});
