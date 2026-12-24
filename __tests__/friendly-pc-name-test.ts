/** A name is never a piece of an IP address. */
import { friendlyPcName } from '@/lib/gateway/candidates';
import { isGeneratedName } from '@/lib/gateway/gateway-name';

test.each(['100.82.1.5', '192.168.1.20:8760', 'fd7a:115c:a1e0::1', '[fd7a:115c:a1e0::1]:8760'])(
  '%s gets a generated name, which the PC’s own replaces',
  (address) => {
    expect(isGeneratedName(friendlyPcName(address))).toBe(true);
  },
);

test('a named address still gives its name', () => {
  expect(friendlyPcName('my-pc.tailnet.ts.net')).toBe('My-pc');
  expect(friendlyPcName('my-pc.local:8760')).toBe('My-pc');
  expect(friendlyPcName('studio:8760')).toBe('Studio');
});
