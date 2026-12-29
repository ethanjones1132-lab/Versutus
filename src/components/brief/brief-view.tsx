import { StyleSheet, View } from 'react-native';

import { SectionHead } from '@/components/tools/section-head';
import { RowGroup, RowGroupRow, Text } from '@/components/ui';
import { useTokens } from '@/hooks/use-tokens';
import type { Brief, BriefWaiting } from '@/lib/brief/brief';
import { clockFace, spokenClock } from '@/lib/routines/day-words';
import type { ResultRow } from '@/lib/routines/results';

export type BriefOpen =
  | { to: 'activity' }
  | { to: 'results' }
  | { to: 'routine'; routine: string }
  | { to: 'result'; row: ResultRow };

const DAY_END = { finished: 'Finished', failed: 'Failed', stopped: 'Stopped', 'cut-off': 'Cut off' } as const;

/** The clock time, and the day when it is not the brief's own. */
function when(at: number, today: number, hour12: boolean): string {
  const date = new Date(at);
  const clock = spokenClock(clockFace(date, hour12));
  return date.toDateString() === new Date(today).toDateString()
    ? `at ${clock}`
    : `${date.toLocaleDateString('en-US', { weekday: 'long' })} at ${clock}`;
}

function waitingLine(entry: BriefWaiting, today: number, hour12: boolean): string {
  switch (entry.kind) {
    case 'approval': return 'Needs your approval';
    case 'question': return 'Asking you a question';
    case 'hermes':
      return entry.since === undefined ? 'Its routines wait until it is back.' : `Down since ${when(entry.since, today, hour12).replace(/^at /, '')}`;
    case 'missed': return `Has not run. It was due ${when(entry.due, today, hour12)}.`;
  }
}

function resultLine(row: ResultRow, today: number, hour12: boolean): string {
  if (row.end === 'finished' && row.headline) return row.headline;
  const said = `${DAY_END[row.end]} ${when(row.endedAt ?? row.startedAt, today, hour12)}.`;
  const why = row.headline ?? row.why?.text;
  return why ? `${said} ${why}` : said;
}

/** The three blocks of the morning brief, in the order they ask for attention. */
export function BriefView({ brief, hour12, onOpen }: { brief: Brief; hour12: boolean; onOpen: (target: BriefOpen) => void }) {
  const tokens = useTokens();
  const { waiting, overnight, today, partial, notes } = brief;
  const more = overnight.total - overnight.results.length;
  return (
    <View>
      {notes.map((note) => <Text key={note} color="secondary" style={styles.note}>{note}</Text>)}

      <SectionHead title="Waiting for you" />
      {waiting.length ? (
        <RowGroup>
          {waiting.map((entry) => (
            <RowGroupRow
              key={entry.kind === 'missed' ? entry.routine : `${entry.kind}:${entry.id}`}
              title={entry.title}
              subtitle={waitingLine(entry, brief.at, hour12)}
              subtitleLines={2}
              onPress={() => onOpen(entry.kind === 'missed' ? { to: 'routine', routine: entry.routine } : { to: 'activity' })}
            />
          ))}
        </RowGroup>
      ) : partial.waiting ? null : <Text color="secondary" style={styles.none}>No approvals, questions or missed routines.</Text>}

      <SectionHead title="Since 6 PM yesterday"
        link={{ label: 'All results', color: tokens.accent, onPress: () => onOpen({ to: 'results' }) }} />
      {overnight.results.length ? (
        <>
          <RowGroup>
            {overnight.results.map((row) => (
              <RowGroupRow
                key={row.id}
                title={row.name}
                subtitle={resultLine(row, brief.at, hour12)}
                subtitleLines={2}
                onPress={() => onOpen({ to: 'result', row })}
              />
            ))}
          </RowGroup>
          {more > 0 ? <Text color="secondary" style={styles.note}>{`${more} more ${more === 1 ? 'is' : 'are'} in Results.`}</Text> : null}
        </>
      ) : overnight.unreadable ? null : <Text color="secondary" style={styles.none}>Nothing has run since then.</Text>}

      <SectionHead title="Due today" />
      {today.length ? (
        <RowGroup>
          {today.map((due) => (
            <RowGroupRow
              key={due.routine}
              title={due.name}
              subtitle={spokenClock(clockFace(new Date(due.at), hour12))}
              onPress={() => onOpen({ to: 'routine', routine: due.routine })}
            />
          ))}
        </RowGroup>
      ) : partial.today ? null : <Text color="secondary" style={styles.none}>Nothing else is due today.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 14, lineHeight: 19, marginTop: 8 },
  none: { fontSize: 15, lineHeight: 21 },
});
