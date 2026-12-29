import { useRouter } from 'expo-router';

import { RowGroup, RowGroupRow } from '@/components/ui';
import { usePcHealth } from '@/context/pc-health-provider';

/** The way to the brief from Activity, on a PC that can write one. */
export function BriefLink({ focused }: { focused: boolean }) {
  const router = useRouter();
  const { settings } = usePcHealth(focused);
  if (!settings?.brief) return null;
  return (
    <RowGroup>
      <RowGroupRow title="Brief" subtitle="What ran overnight and what is due today" subtitleLines={2}
        onPress={() => router.push('/brief')} />
    </RowGroup>
  );
}
