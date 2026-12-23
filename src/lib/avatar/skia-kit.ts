/**
 * Skia, if it can be loaded. Bot icons are on every screen, so a Skia that will
 * not start must cost them their finish, never the screen.
 */
export function skiaKit(): typeof import('@shopify/react-native-skia') | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- a plain import would throw before anything could catch it
    return require('@shopify/react-native-skia');
  } catch {
    return null;
  }
}
