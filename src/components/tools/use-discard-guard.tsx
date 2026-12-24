import { useState } from 'react';

import { ConfirmSheet } from '@/components/ui';

/** Leaving with unsaved changes asks first; without any it just leaves. */
export function useDiscardGuard(dirty: boolean) {
  const [pending, setPending] = useState<() => void>();
  return {
    leave: (action: () => void) => {
      if (dirty) setPending(() => action);
      else action();
    },
    sheet: (
      <ConfirmSheet quiet
        visible={!!pending}
        eyebrow=""
        title="Discard changes?"
        message="What you changed here will be lost."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onCancel={() => setPending(undefined)}
        onConfirm={() => {
          setPending(undefined);
          pending?.();
        }}
      />
    ),
  };
}
