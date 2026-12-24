import { reconnectChoice } from '@/lib/gateway/reconnect-choice';
import type { GatewayProfile } from '@/lib/gateway/types';

function pc(id: string, extra: Partial<GatewayProfile> = {}): GatewayProfile {
  return { id, name: id, url: `http://${id}:8760`, createdAt: 0, ...extra } as GatewayProfile;
}

describe('reconnectChoice', () => {
  test('the chosen gateway, with only other PCs that share its Gate id', () => {
    const relay = pc('relay', { gateId: 'g1' });
    const tail = pc('tail', { gateId: 'g1' });
    const other = pc('other', { gateId: 'g2' });
    const unknown = pc('unknown');
    const child = pc('relay::p', { gateId: 'g1', parentId: 'relay' });
    expect(reconnectChoice({ gateways: [relay, child, tail, other, unknown], activeId: 'relay' })).toEqual({
      kind: 'saved',
      gateway: relay,
      sameGate: [tail],
    });
  });

  test('two gateways with no Gate id are not the same Gate', () => {
    const a = pc('a', { gateId: '' });
    const b = pc('b', { gateId: '' });
    expect(reconnectChoice({ gateways: [a, b], activeId: 'a' })).toEqual({ kind: 'saved', gateway: a, sameGate: [] });
    expect(reconnectChoice({ gateways: [pc('c'), pc('d')], activeId: 'c' })).toMatchObject({ sameGate: [] });
  });

  test('a chosen child profile stays chosen', () => {
    const child = pc('a::p', { parentId: 'a' });
    expect(reconnectChoice({ gateways: [pc('a'), child, pc('b')], activeId: 'a::p' })).toMatchObject({
      kind: 'saved',
      gateway: child,
    });
  });

  test('nothing chosen and one saved PC gives that one', () => {
    const only = pc('only');
    const child = pc('only::p', { parentId: 'only' });
    expect(reconnectChoice({ gateways: [only, child], activeId: null })).toEqual({
      kind: 'saved',
      gateway: only,
      sameGate: [],
    });
  });

  test('nothing chosen and several saved asks the person', () => {
    expect(reconnectChoice({ gateways: [pc('a'), pc('b')], activeId: null })).toEqual({ kind: 'choose' });
    // An id that names nothing saved is the same as none chosen.
    expect(reconnectChoice({ gateways: [pc('a'), pc('b')], activeId: 'gone' })).toEqual({ kind: 'choose' });
  });

  test('nothing saved leaves discovery', () => {
    expect(reconnectChoice({ gateways: [], activeId: null })).toEqual({ kind: 'discover' });
    expect(reconnectChoice({ gateways: [], activeId: 'gone' })).toEqual({ kind: 'discover' });
  });
});
