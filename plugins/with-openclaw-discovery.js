const { withInfoPlist, withAndroidManifest } = require('@expo/config-plugins');

const BONJOUR_SERVICE = '_openclaw-gw._tcp';

// The one name the app's cleartext policy trusts by hostname rather than by
// address: `TS_NET_SUFFIX` in src/lib/gateway/security.ts. ATS cannot express
// the RFC 1918 / CGNAT / ULA ranges, and it refuses wildcard domains, so the
// plist names this suffix with NSIncludesSubdomains — exactly the set of hosts
// `isTrustedCleartextHost` allows by name, and nothing more. Every other
// trusted host is reached by loopback/LAN/CGNAT address or an unqualified
// name, which NSAllowsLocalNetworking covers and NSExceptionDomains cannot
// name (it takes domains, not address ranges).
const TAILNET_DOMAIN = 'ts.net';

// Blanket switches that would exempt every host. The app's own predicate is the
// gate, but the plist must not widen the surface past it, so these are removed
// even if an earlier mod added one.
const BLANKET_ATS_FLAGS = [
  'NSAllowsArbitraryLoads',
  'NSAllowsArbitraryLoadsInWebContent',
  'NSAllowsArbitraryLoadsForMedia',
];

function withOpenClawDiscovery(config) {
  config = withInfoPlist(config, (config) => {
    config.modResults.NSLocalNetworkUsageDescription =
      config.modResults.NSLocalNetworkUsageDescription ??
      'Versutus discovers OpenClaw gateways on your local network.';
    const existing = config.modResults.NSBonjourServices ?? [];
    if (!existing.includes(BONJOUR_SERVICE)) {
      config.modResults.NSBonjourServices = [...existing, BONJOUR_SERVICE];
    }
    // Gateways are reached over plain HTTP on LAN/tailnet, and the trusted
    // host set is known only at runtime (a LAN IP, a MagicDNS name). Scoped to
    // what ATS can express and the app's policy allows: local networking, plus
    // the `ts.net` suffix `isTrustedCleartextHost` (src/lib/gateway/security.ts)
    // trusts. The policy itself stays the gate: it refuses a cleartext origin
    // off the trusted local network before a profile is saved or a request is
    // built. Android's `usesCleartextTraffic` is the same kind of boolean (see
    // app.json), and `npm run verify:config` pins both this scope and the
    // absence of the blanket flag.
    const existingAts =
      config.modResults.NSAppTransportSecurity &&
      typeof config.modResults.NSAppTransportSecurity === 'object'
        ? config.modResults.NSAppTransportSecurity
        : {};
    const scopedAts = { ...existingAts };
    for (const flag of BLANKET_ATS_FLAGS) delete scopedAts[flag];
    const existingDomains =
      scopedAts.NSExceptionDomains && typeof scopedAts.NSExceptionDomains === 'object'
        ? scopedAts.NSExceptionDomains
        : {};
    const existingTailnet =
      existingDomains[TAILNET_DOMAIN] && typeof existingDomains[TAILNET_DOMAIN] === 'object'
        ? existingDomains[TAILNET_DOMAIN]
        : {};
    config.modResults.NSAppTransportSecurity = {
      ...scopedAts,
      NSAllowsLocalNetworking: true,
      NSExceptionDomains: {
        ...existingDomains,
        [TAILNET_DOMAIN]: {
          ...existingTailnet,
          NSExceptionAllowsInsecureHTTPLoads: true,
          NSIncludesSubdomains: true,
        },
      },
    };
    return config;
  });

  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults.manifest;
    if (!manifest.$) manifest.$ = {};
    manifest.$['xmlns:android'] = manifest.$['xmlns:android'] ?? 'http://schemas.android.com/apk/res/android';
    const permissions = manifest['uses-permission'] ?? [];
    const required = [
      'android.permission.INTERNET',
      'android.permission.ACCESS_NETWORK_STATE',
      'android.permission.ACCESS_WIFI_STATE',
      'android.permission.CHANGE_WIFI_MULTICAST_STATE',
    ];
    for (const name of required) {
      if (!permissions.some((entry) => entry.$?.['android:name'] === name)) {
        permissions.push({ $: { 'android:name': name } });
      }
    }
    manifest['uses-permission'] = permissions;
    return config;
  });

  return config;
}

module.exports = withOpenClawDiscovery;