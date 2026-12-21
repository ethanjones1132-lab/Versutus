import { systemLinkRoute } from '@/lib/gateway/deep-link';

/** Expo Router asks this before routing a link the system handed the app. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return systemLinkRoute(path);
}
