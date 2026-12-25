import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BaseSheet, SwitchRow, Text } from '@/components/ui';
import { USAGE_ALERT_DEFAULTS, type UsageAlerts } from '@/lib/usage/alerts';

const ROWS: { key: keyof UsageAlerts; title: string; body: string }[] = [
  { key: 'nearlyOut', title: 'A plan is nearly out', body: 'When 10% of any limit is left' },
  { key: 'runsOutEarly', title: 'It will run out early', body: 'At most once a day per plan' },
  { key: 'refilled', title: 'A full plan refills', body: 'So you can pick the work back up' },
  { key: 'newWeek', title: 'A new week starts', body: 'Every plan, every time' },
];

/**
 * The bell. The first three notices start on. A missing route says to update
 * the PC, and the switches stay as they were.
 */
export function AlertsSheet({
  visible,
  onClose,
  load,
  save,
}: {
  visible: boolean;
  onClose: () => void;
  load: () => Promise<UsageAlerts>;
  save: (next: UsageAlerts) => Promise<UsageAlerts>;
}) {
  const [alerts, setAlerts] = useState<UsageAlerts>(USAGE_ALERT_DEFAULTS);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!visible) return undefined;
    let cancel = false;
    void load().then(
      (next) => {
        if (!cancel) {
          setAlerts(next);
          setNote('');
        }
      },
      () => {
        if (!cancel) setNote('Update Versutus on your PC');
      },
    );
    return () => {
      cancel = true;
    };
  }, [visible, load]);

  if (!visible) return null;

  function toggle(key: keyof UsageAlerts, value: boolean) {
    const next = { ...alerts, [key]: value };
    setAlerts(next);
    void save(next).catch(() => setNote('Update Versutus on your PC'));
  }

  return (
    <BaseSheet visible title="Tell me when" note="Even with the app closed" onClose={onClose}>
      <View style={styles.list}>
        {note ? <Text color="secondary">{note}</Text> : null}
        {ROWS.map((row) => (
          <SwitchRow
            key={row.key}
            title={row.title}
            body={row.body}
            value={alerts[row.key]}
            onValueChange={(value) => toggle(row.key, value)}
          />
        ))}
      </View>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  list: { gap: 4, paddingBottom: 12 },
});
