import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SwitchRowProps } from '@/components/ui';

const source = readFileSync(join(process.cwd(), 'src/components/ui/SwitchRow.tsx'), 'utf8');

const validContract: SwitchRowProps = {
  title: 'Automatic connection',
  body: 'Connect to saved gateways on launch.',
  value: true,
  onValueChange: () => undefined,
};

describe('SwitchRow contract', () => {
  test('owns the title, optional body, value and change handler', () => {
    expect(validContract.value).toBe(true);
    expect(validContract.title).toBe('Automatic connection');
    expect(source).toContain('title: string;');
    expect(source).toContain('body?: string;');
    expect(source).toContain('value: boolean;');
    expect(source).toContain('onValueChange: (value: boolean) => void;');
    expect(source).toContain('accessibilityLabel={title}');
  });
});
