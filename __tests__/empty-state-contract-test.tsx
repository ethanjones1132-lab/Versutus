import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { EmptyStateProps } from '@/components/ui';

const source = readFileSync(join(process.cwd(), 'src/components/ui/EmptyState.tsx'), 'utf8');

const validContract: EmptyStateProps = {
  icon: { ios: 'tray', android: 'inbox', web: 'inbox' },
  title: 'Nothing here yet',
  body: 'Items will appear here when they are available.',
  action: { label: 'Refresh', onPress: () => undefined },
};

describe('EmptyState contract', () => {
  test('uses one body field and a single optional action object', () => {
    expect(validContract.body).toContain('Items will appear');
    expect(validContract.action?.label).toBe('Refresh');
    expect(source).toContain('body: string;');
    expect(source).toContain('action?: { label: string; onPress: () => void };');
    expect(source).not.toContain('description?: string;');
    expect(source).not.toContain('actionLabel?: string;');
    expect(source).not.toContain('onAction?: () => void;');
  });
});
