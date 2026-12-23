import { useRouter } from 'expo-router';

import { Screen } from '@/components/ui';
import { CouncilPanel } from '@/components/tools/council-panel';

export default function CouncilScreen() {
  const router = useRouter();
  return (
    <Screen>
      <CouncilPanel onClose={() => router.canGoBack() ? router.back() : router.replace('/chat')} />
    </Screen>
  );
}
