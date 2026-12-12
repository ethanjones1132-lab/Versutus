// What ships in a release bundle.
//
// `src/app/dev` is a development affordance: the visual baseline lab at
// `/dev/preview` (with its 40 `sess_preview_*` fixture sessions and mock chat),
// the call banner lab at `/dev/call`, and their layout. It used to be hidden
// only at runtime — `src/app/dev/_layout.tsx` redirected away outside `__DEV__`
// and the root layout skipped the `dev` screen — while the route modules and
// every fixture string still sat in the production JavaScript, so they shipped
// in the Play Store bundle (VS-212).
//
// Expo Router discovers routes with a `require.context()` over `src/app`
// (expo-router/_ctx.js), and Metro builds that context from its file map. A
// path matched by `resolver.blockList` is never added to the file map, so a
// blocked route file is not merely unreachable: it is not a route at all, and
// modules that only it imported (the preview fixtures) drop out of the graph
// with it.
//
// The exclusion only relaxes for an explicit development build. `expo start`
// and `expo export --dev` set NODE_ENV=development; `expo export` forces
// NODE_ENV=production before Metro's config is loaded. Anything else — unset,
// `test`, a stray value — is treated as production so a missing flag can never
// put fixture data back in a release bundle.
const { getDefaultConfig } = require('expo/metro-config');

/**
 * Matches the `src/app/dev` route directory in every shape `metro-file-map`
 * tests a path: the absolute path checked while crawling, and the
 * project-relative "normal" path checked while watching, with either
 * separator. The ending boundary keeps sibling names such as
 * `src/app/device.tsx` out of the net.
 */
const DEV_ROUTE_DIRECTORY = /(?:^|[\\/])src[\\/]app[\\/]dev(?:[\\/]|$)/;

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

if (process.env.NODE_ENV !== 'development') {
  // Expo's defaults already block `.expo/types` and friends; append rather than
  // replace so those stay in force.
  const defaults = config.resolver.blockList;
  config.resolver.blockList = [
    ...(Array.isArray(defaults) ? defaults : defaults ? [defaults] : []),
    DEV_ROUTE_DIRECTORY,
  ];
}

module.exports = config;
