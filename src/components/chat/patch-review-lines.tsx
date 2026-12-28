/** A file's patch as lines, each one open to a comment. docs/plans/2026-12-28-review-code-changes.md. */
import { StyleSheet, View } from 'react-native';

import { Button, PressableScale, Text, TextField } from '@/components/ui';
import { FontFamily, Radius, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { canComment, type PatchLine, type ReviewComment } from '@/lib/chat/review-comments';

export type PatchEdit = { path: string; line: PatchLine; words: string };

export function PatchReviewLines({
  path,
  lines,
  comments,
  editing,
  onEdit,
  onSave,
  onRemove,
}: {
  path: string;
  lines: PatchLine[];
  comments: ReviewComment[];
  editing: PatchEdit | null;
  onEdit: (edit: PatchEdit | null) => void;
  onSave: () => void;
  onRemove: (comment: ReviewComment) => void;
}) {
  const tokens = useTokens();
  return (
    <View style={[styles.patch, { backgroundColor: tokens.glass, borderColor: tokens.border }]}>
      {lines.map((line) => {
        const note = comments.find((entry) => entry.path === path && entry.index === line.index);
        const open = editing?.path === path && editing.line.index === line.index;
        const tint = line.kind === 'added'
          ? tokens.statusConnectedMuted
          : line.kind === 'removed'
            ? tokens.statusDisconnectedMuted
            : undefined;
        const sign = line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' ';
        const quiet = line.kind === 'hunk' || line.kind === 'meta';
        return (
          <View key={line.index}>
            <PressableScale
              onPress={canComment(line) ? () => onEdit({ path, line, words: note?.words ?? '' }) : undefined}
              disabled={!canComment(line)}
              accessibilityRole={canComment(line) ? 'button' : undefined}
              accessibilityLabel={canComment(line)
                ? `Line ${line.line ?? ''}, ${line.kind === 'context' ? 'unchanged' : line.kind}: ${line.text}. Comment on it.`
                : line.text}
              style={[styles.line, tint ? { backgroundColor: tint } : null]}>
              <Text style={[styles.lineNo, { color: tokens.textTertiary }]}>
                {line.line !== undefined ? String(line.line) : ''}
              </Text>
              <Text
                style={[styles.code, { color: quiet ? tokens.textTertiary : tokens.textPrimary }]}
                numberOfLines={line.kind === 'meta' ? 1 : undefined}>
                {quiet ? line.text : `${sign} ${line.text}`}
              </Text>
            </PressableScale>
            {note && !open ? (
              <PressableScale
                onPress={() => onEdit({ path, line, words: note.words })}
                accessibilityRole="button"
                accessibilityLabel={`Your comment: ${note.words}. Edit it.`}
                style={[styles.note, { borderColor: tokens.border }]}>
                <Text variant="callout">{note.words}</Text>
              </PressableScale>
            ) : null}
            {open ? (
              <View style={styles.editor}>
                <TextField
                  value={editing.words}
                  onChangeText={(words) => onEdit({ ...editing, words })}
                  placeholder="What should the agent change here?"
                  accessibilityLabel={`Comment on line ${line.line ?? ''}`}
                  autoFocus
                  multiline
                />
                <View style={styles.keys}>
                  {note ? (
                    <Button
                      label="Remove"
                      size="sm"
                      variant="secondary"
                      onPress={() => onRemove(note)}
                    />
                  ) : null}
                  <Button label="Cancel" size="sm" variant="secondary" onPress={() => onEdit(null)} />
                  <Button label={note ? 'Save comment' : 'Add comment'} size="sm" onPress={onSave} disabled={!editing.words.trim()} />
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
  patch: { borderRadius: Radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', paddingVertical: Spacing.one },
  line: { flexDirection: 'row', minHeight: 24, paddingHorizontal: Spacing.two, alignItems: 'flex-start' },
  lineNo: { width: 36, fontFamily: FontFamily.monoRegular, fontSize: 12, lineHeight: 20 },
  code: { flex: 1, fontFamily: FontFamily.monoRegular, fontSize: 12, lineHeight: 20 },
  note: { marginHorizontal: Spacing.two, marginVertical: Spacing.one, padding: Spacing.two, borderRadius: Radius.md, borderWidth: StyleSheet.hairlineWidth },
  editor: { gap: Spacing.one, padding: Spacing.two },
  keys: { flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.one, flexWrap: 'wrap' },
});
