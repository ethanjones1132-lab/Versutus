import { Stack } from 'expo-router';

import { GatewaySpendProvider } from '@/hooks/use-gateway-spend';

/** Usage, one plan, and one Bot share the catalogue read and the Bot wave. */
export default function UsageLayout() {
  return (
    <GatewaySpendProvider>
      <Stack screenOptions={{ headerShown: false }} />
    </GatewaySpendProvider>
  );
}
