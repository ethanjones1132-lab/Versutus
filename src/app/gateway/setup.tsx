import { useLocalSearchParams } from 'expo-router';

import { GatewaysPage } from '@/components/gateway/gateways-page';
import { SectionPage } from '@/components/gateway/section-page';
import { sectionFor } from '@/lib/gateway/on-this-pc';

/**
 * Gateways, and with `section` one of the pages behind it: what was six tabs is
 * the PC you are on, the others, and a page for each thing on it.
 */
export default function GatewaySetupScreen() {
  const { section } = useLocalSearchParams<{ section?: string | string[] }>();
  const page = sectionFor(section);
  return page ? <SectionPage section={page} /> : <GatewaysPage />;
}
