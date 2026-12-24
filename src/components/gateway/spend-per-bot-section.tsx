import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Button, Text, TextField } from '@/components/ui';
import { LineRow } from '@/components/usage/line-row';
import { Spacing } from '@/constants/tokens';
import { applySpendCapInput, botBudget, type BotBudgets } from '@/lib/gateway/budgets';
import { formatCost } from '@/lib/format';
import type { BotSpendReport } from '@/lib/gateway/spend-report';

/**
 * Caps for the Bots on this phone. The amount is this device's, and a run
 * started here stops at it. A read that could not be split by Bot says so
 * and lists no one. An empty roster draws nothing.
 */
export function SpendPerBotSection({
  report,
  gatewayId,
  budgets,
  onSetBudget,
}: {
  report: BotSpendReport;
  gatewayId?: string;
  budgets?: BotBudgets;
  onSetBudget?: (botId: string, cap: number | undefined) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [capNotice, setCapNotice] = useState<string | null>(null);

  if (report.degraded) {
    return <Text color="secondary">Could not be read for each Bot.</Text>;
  }

  if (report.rows.length === 0) return null;

  const canEdit = Boolean(onSetBudget && gatewayId);
  return (
    <View>
      {report.rows.map((row, index) => {
        const cap = canEdit && budgets && gatewayId ? botBudget(budgets, gatewayId, row.botId) : undefined;
        const open = editing === row.botId;
        return (
          <View key={row.botId}>
            <LineRow
              first={index === 0}
              title="Cap"
              detail={row.failed ? 'Could not be read' : 'Work started from this phone stops here'}
              value={row.failed ? '' : cap === undefined ? 'None yet' : formatCost(cap)}
              onPress={canEdit ? () => {
                setCapNotice(null);
                setDraft(cap === undefined ? '' : String(cap));
                setEditing(open ? null : row.botId);
              } : undefined}
              label={`Cap for ${row.label}`}
            />
            {canEdit && open ? (
              <View style={styles.editorGroup}>
                {capNotice ? (
                  <Text variant="caption" color="statusDisconnected">{capNotice}</Text>
                ) : null}
                <View style={styles.editor}>
                  <TextField value={draft} onChangeText={setDraft} placeholder="5" />
                  <Button
                    label="Save cap"
                    size="sm"
                    onPress={() => {
                      const outcome = applySpendCapInput(draft);
                      if (!outcome.accepted) {
                        setCapNotice(
                          'Enter a positive amount, like 5 or $1,500.00 — or use Clear to remove the cap.',
                        );
                        return;
                      }
                      setCapNotice(null);
                      onSetBudget?.(row.botId, outcome.cap);
                      setEditing(null);
                    }}
                  />
                  <Button
                    label="Clear"
                    variant="ghost"
                    size="sm"
                    onPress={() => {
                      setCapNotice(null);
                      onSetBudget?.(row.botId, undefined);
                      setEditing(null);
                    }}
                  />
                </View>
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  editor: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingBottom: Spacing.two,
  },
  editorGroup: { gap: Spacing.one },
});
