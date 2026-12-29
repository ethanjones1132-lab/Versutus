import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { CodeBlock } from '@/components/chat/markdown/code-block';
import { PatchReviewLines, type PatchEdit } from '@/components/chat/patch-review-lines';
import { BaseSheet, Button, ListRow, Text } from '@/components/ui';
import { Radius, Spacing } from '@/constants/tokens';
import { useTokens } from '@/hooks/use-tokens';
import { patchLines, reviewMessage, type ReviewComment } from '@/lib/chat/review-comments';
import type { SessionChangeFile, SessionChanges } from '@/lib/gateway/manifest-client';

/**
 * What the agent changed, file by file. Where the chat can send, a line can be
 * commented on and the comments go to the agent as one message; where the
 * Gate lists a file's fingerprint, its changes can be discarded with a copy
 * kept, and brought back. docs/plans/2026-12-28-review-code-changes.md.
 */
export function SessionChangesSheet({
  visible,
  sessionId,
  onClose,
  loadChanges,
  onSendComments,
  onDiscard,
  onRestore,
}: {
  visible: boolean;
  sessionId?: string;
  onClose: () => void;
  loadChanges: (sessionId: string) => Promise<SessionChanges>;
  /** Sends the comments as one message; true once the chat took it. */
  onSendComments?: (text: string) => Promise<boolean>;
  /** Discards one listed file's changes; answers the kept copy's id. */
  onDiscard?: (sessionId: string, file: SessionChangeFile) => Promise<{ copyId: string }>;
  onRestore?: (sessionId: string, copyId: string) => Promise<void>;
}) {
  const tokens = useTokens();
  const scrollRef = useRef<ScrollView>(null);
  const [result, setResult] = useState<SessionChanges | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reads, setReads] = useState(0);
  const [comments, setComments] = useState<ReviewComment[]>([]);
  const [editing, setEditing] = useState<PatchEdit | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  /** Files discarded on this visit, so each can be brought back. */
  const [kept, setKept] = useState<{ path: string; copyId: string }[]>([]);

  // A new visit, or a new chat, starts clean.
  const visit = `${visible ? 'open' : 'shut'}:${sessionId ?? ''}`;
  const [seenVisit, setSeenVisit] = useState(visit);
  if (seenVisit !== visit) {
    setSeenVisit(visit);
    setComments([]);
    setEditing(null);
    setSaid(null);
    setConfirming(null);
    setKept([]);
    setSelectedPath(null);
  }

  useEffect(() => {
    if (!visible || !sessionId) return;
    let current = true;
    void Promise.resolve().then(() => {
      if (!current) return null;
      setLoading(true);
      setResult(null);
      setError(null);
      return loadChanges(sessionId);
    }).then((changes) => {
      if (!changes) return;
      if (current) setResult(changes);
    }).catch((cause: unknown) => {
      if (current) setError(cause instanceof Error ? cause.message : String(cause));
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [loadChanges, sessionId, visible, reads]);

  const files = result?.files ?? [];
  const selected = files.find((file) => file.path === selectedPath) ?? files[0];
  const patch = selected?.patch;
  const lines = patch ? patchLines(patch) : [];
  const commenting = Boolean(onSendComments);
  const canDiscard = (file?: SessionChangeFile) =>
    Boolean(onDiscard && sessionId && result?.scope === 'workspace' && file?.fingerprint);

  const addComment = () => {
    if (!editing || !editing.words.trim()) return;
    const { path, line, words } = editing;
    setComments((prev) => [
      ...prev.filter((entry) => !(entry.path === path && entry.index === line.index)),
      { path, index: line.index, kind: line.kind, line: line.line, code: line.text, words: words.trim() },
    ]);
    setEditing(null);
  };
  const send = useCallback(async () => {
    if (!onSendComments || comments.length === 0 || sending) return;
    setSending(true);
    setSaid(null);
    try {
      if (await onSendComments(reviewMessage(comments))) {
        setComments([]);
        onClose();
      } else {
        setSaid('The comments weren’t sent. They are still here.');
      }
    } catch {
      setSaid('The comments weren’t sent. They are still here.');
    } finally {
      setSending(false);
    }
  }, [comments, onClose, onSendComments, sending]);

  const discard = async (file: SessionChangeFile) => {
    if (!onDiscard || !sessionId || working) return;
    setWorking(true);
    setSaid(null);
    try {
      const { copyId } = await onDiscard(sessionId, file);
      setKept((prev) => [...prev, { path: file.path, copyId }]);
      setComments((prev) => prev.filter((entry) => entry.path !== file.path));
      setConfirming(null);
      setReads((count) => count + 1);
    } catch (cause) {
      setConfirming(null);
      setSaid(cause instanceof Error ? cause.message : 'The changes couldn’t be discarded.');
    } finally {
      setWorking(false);
    }
  };
  const bringBack = async (copy: { path: string; copyId: string }) => {
    if (!onRestore || !sessionId || working) return;
    setWorking(true);
    setSaid(null);
    try {
      await onRestore(sessionId, copy.copyId);
      setKept((prev) => prev.filter((entry) => entry.copyId !== copy.copyId));
      setSelectedPath(copy.path);
      setReads((count) => count + 1);
    } catch (cause) {
      setSaid(cause instanceof Error ? cause.message : 'The file couldn’t be brought back.');
    } finally {
      setWorking(false);
    }
  };

  const caption = result?.scope === 'workspace'
    ? `Uncommitted changes in the agent’s folder, read from git. Edits made outside this chat show here too.${commenting ? ' Tap a line to comment on it.' : ''}`
    : commenting
      ? 'Tap a line to comment on it. This backend does not offer discarding its changes from here.'
      : 'Read-only review. This backend does not offer approve or reject for file changes.';
  const count = comments.length;

  return (
    <BaseSheet
      visible={visible}
      title="Changes"
      onClose={onClose}
      closeLabel="Dismiss"
      footer={count > 0 ? (
        <Button
          label={`Send ${count} ${count === 1 ? 'comment' : 'comments'}`}
          onPress={() => void send()}
          busy={sending}
          disabled={sending}
        />
      ) : undefined}>
      <ScrollView ref={scrollRef} showsVerticalScrollIndicator={false} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {loading ? <Text color="tertiary">Loading session changes…</Text> : null}
        {error ? <Text color="secondary">Could not load session changes: {error}</Text> : null}
        {said ? <Text color="statusDisconnected">{said}</Text> : null}
        {kept.map((copy) => (
          <View key={copy.copyId} style={[styles.kept, { borderColor: tokens.border }]}>
            <Text variant="callout" style={styles.flex}>{`Discarded ${copy.path}. A copy is kept on your PC.`}</Text>
            {onRestore ? (
              <Button label="Bring it back" size="sm" variant="secondary" onPress={() => void bringBack(copy)} disabled={working} />
            ) : null}
          </View>
        ))}
        {result && !result.supported ? (
          <Text color="secondary">{unsupportedCopy(result.reason)}</Text>
        ) : null}
        {result?.supported ? (
          <>
            <Text variant="caption" color="tertiary">{caption}</Text>
            {result.truncated ? (
              <Text variant="caption" color="tertiary">{`More files changed than fit here. The list shows the first ${files.length}.`}</Text>
            ) : null}
            {files.length === 0 ? <Text color="secondary">No changed files in this session.</Text> : null}
            <View style={styles.files}>
              {files.map((file, index) => {
                const notes = comments.filter((entry) => entry.path === file.path).length;
                return (
                  <View key={`${file.path}:${index}`} style={index > 0 ? [styles.ruled, { borderTopColor: tokens.borderSubtle }] : null}>
                    <ListRow
                      title={file.path}
                      subtitle={[
                        file.status === 'too_large'
                          ? 'Diff too large to display'
                          : file.binary
                            ? `${file.status} · binary file`
                            : `${file.status} · +${file.additions} −${file.deletions}`,
                        notes > 0 ? `${notes} ${notes === 1 ? 'comment' : 'comments'}` : '',
                      ].filter(Boolean).join(' · ')}
                      selected={file === selected}
                      chevron={false}
                      onPress={() => { setSelectedPath(file.path); setEditing(null); setConfirming(null); }}
                    />
                  </View>
                );
              })}
            </View>
            {selected?.patch && commenting ? (
              <PatchReviewLines
                path={selected.path}
                lines={lines}
                comments={comments}
                editing={editing}
                onEdit={setEditing}
                onSave={addComment}
                onRemove={(note) => {
                  setComments((prev) => prev.filter((entry) => entry !== note));
                  setEditing(null);
                }}
              />
            ) : null}
            {selected?.patch && !commenting ? <CodeBlock code={selected.patch} language="diff" /> : null}
            {selected?.status === 'too_large' ? (
              <Text color="tertiary">This file’s patch exceeds the Gate’s 200 KB per-session display limit.</Text>
            ) : null}
            {selected?.binary ? <Text color="tertiary">A binary file has no text changes to show.</Text> : null}
            {selected && !selected.patch && !selected.binary && selected.status !== 'too_large' ? (
              <Text color="tertiary">The backend listed this file but did not provide a patch.</Text>
            ) : null}
            {selected && canDiscard(selected) ? (
              confirming === selected.path ? (
                // It opens under a diff that already fills the sheet: go to it.
                <View
                  onLayout={() => scrollRef.current?.scrollToEnd({ animated: true })}
                  style={[styles.confirm, { borderColor: tokens.border }]}>
                  <Text variant="callout">{`Discard the changes to ${selected.path}? It goes back to its last commit. A copy is kept on your PC for 7 days, so you can bring it back.`}</Text>
                  <View style={styles.keys}>
                    <Button label="Keep" size="sm" variant="secondary" onPress={() => setConfirming(null)} disabled={working} />
                    <Button label="Discard" size="sm" variant="destructive" onPress={() => void discard(selected)} busy={working} disabled={working} />
                  </View>
                </View>
              ) : (
                <Button label="Discard changes to this file" variant="secondary" onPress={() => setConfirming(selected.path)} disabled={working} />
              )
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </BaseSheet>
  );
}

function unsupportedCopy(reason: string | undefined): string {
  if (reason === 'not_a_git_repository') {
    return 'The agent’s folder is not a git repository, so there is nothing to compare its changes against.';
  }
  if (reason === 'git_not_installed') return 'Git is not installed on the PC, so the agent’s changes cannot be read.';
  return 'This backend does not expose session diffs. Changes are unavailable here.';
}

const styles = StyleSheet.create({
  content: {
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  // A row pads its own words by 8; hung out by that, they sit on the sheet's margin.
  files: { marginHorizontal: -Spacing.two },
  ruled: { borderTopWidth: StyleSheet.hairlineWidth },
  keys: { flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.one, flexWrap: 'wrap' },
  confirm: { gap: Spacing.two, padding: Spacing.two, borderRadius: Radius.md, borderWidth: StyleSheet.hairlineWidth },
  kept: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, padding: Spacing.two, borderRadius: Radius.md, borderWidth: StyleSheet.hairlineWidth },
  flex: { flex: 1 },
});
