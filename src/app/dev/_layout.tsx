import { Redirect, Stack } from 'expo-router';

import { VersutusDarkTheme } from '@/constants/navigation-theme';

// `metro.config.js` keeps this route group out of production JavaScript, so a
// release export has no /dev/preview at all. This redirect stays as the runtime
// guard for any bundle that still contains the group (VS-212).
export default function DevLayout() {
  if (!__DEV__) {
    return <Redirect href="/" />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerStyle: { backgroundColor: VersutusDarkTheme.colors.card },
        headerTintColor: VersutusDarkTheme.colors.text,
        contentStyle: { backgroundColor: VersutusDarkTheme.colors.background },
      }}>
      <Stack.Screen name="preview" options={{ title: 'UI Preview' }} />
      <Stack.Screen name="call" options={{ title: 'Call banner' }} />
    </Stack>
  );
}