import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';

import { BackendLogo } from '@/components/brand/backend-logo';
import { Button, Icon, PressableScale, Text } from '@/components/ui';
import { FontFamily, Palette, Radius, Spacing } from '@/constants/tokens';
import type { CodingTool } from '@/lib/gateway/environment-client';
import { hexAlpha } from '@/lib/stage/composer-light';

/**
 * The Coding tools page's two known tools, each with one state and at most one
 * action. An old Gate (tools === null) shows only "Something else".
 */
export function CodingTools({
  tools,
  onConnect,
  onSomethingElse,
  busyTool = null,
}: {
  /** null means the Gate predates /v1/environments/tools. */
  tools: readonly CodingTool[] | null;
  onConnect: (tool: 'grok' | 'antigravity') => void | Promise<void>;
  onSomethingElse: () => void;
  busyTool?: string | null;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const connecting = useRef<string | null>(null);
  const cards = (tools ?? []).filter((tool) => tool.state !== 'connected');
  const connected = (tools ?? []).filter((tool) => tool.state === 'connected');

  async function copy(command: string) {
    try {
      await Clipboard.setStringAsync(command);
      setCopied(command);
    } catch { /* the command is still visible to copy by hand */ }
  }

  return (
    <View style={styles.page}>
      <Text style={styles.heading}>Coding tools</Text>
      {cards.map((tool) => {
        const command = tool.state === 'signed-out'
          ? tool.signInCommand
          : tool.state === 'missing' || tool.state === 'old' ? tool.installCommand : undefined;
        const subtitle = tool.state === 'found' ? 'On your PC, signed in'
          : tool.state === 'signed-out' ? 'Signed out'
            : tool.state === 'old' ? 'Needs a newer version'
              : 'Not on your PC yet';
        const body = tool.state === 'found'
          ? tool.approvesAll
            ? 'It’s set to approve everything by itself on this PC.\nFrom here it will always ask you first.'
            : null
          : tool.state === 'signed-out'
            ? 'Sign in on your PC, then come back here.'
            : tool.state === 'old'
              ? 'Install the newest version on your PC, then come back here.'
              : 'Install it on your PC, then come back here.';
        return (
          <View key={tool.tool} style={styles.card}>
            <View style={styles.top}>
              <BackendLogo backend={{ id: `acp:${tool.tool}`, tool: tool.tool }} size={52} />
              <View style={styles.identity}>
                <Text style={styles.name}>{tool.tool === 'grok' ? 'Grok Build' : tool.label}</Text>
                <Text color="secondary" style={styles.subtitle}>{subtitle}</Text>
              </View>
            </View>
            {body ? <Text color="secondary" style={styles.body}>{body}</Text> : null}
            {command ? (
              <View style={styles.commandBox}>
                <Text style={styles.command} numberOfLines={2}>{command}</Text>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel={copied === command ? 'Copied' : `Copy ${command}`}
                  onPress={() => void copy(command)}
                  style={styles.copy}>
                  <Icon
                    name={{ ios: 'doc.on.doc', android: 'content-copy', web: 'content-copy' }}
                    size={17}
                    color="secondary"
                  />
                </PressableScale>
              </View>
            ) : null}
            {tool.state === 'found' ? (
              <Button
                label="Connect"
                onPress={() => {
                  if (connecting.current) return;
                  connecting.current = tool.tool;
                  void Promise.resolve(onConnect(tool.tool)).finally(() => { connecting.current = null; });
                }}
                disabled={busyTool === tool.tool}
                busy={busyTool === tool.tool}
                style={styles.connect}
              />
            ) : null}
          </View>
        );
      })}
      {connected.length > 0 ? (
        <View style={styles.connected}>
          <Text color="secondary" style={styles.connectedLabel}>Connected</Text>
          <View style={styles.connectedRow}>
            {connected.map((tool) => (
              <View key={tool.tool} accessible accessibilityLabel={tool.label}>
                <BackendLogo backend={{ id: `acp:${tool.tool}`, tool: tool.tool }} size={44} />
              </View>
            ))}
          </View>
        </View>
      ) : null}
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Something else"
        onPress={onSomethingElse}
        style={styles.other}>
        <Text style={styles.otherText}>Something else</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: 14 },
  heading: { fontFamily: FontFamily.serif, fontSize: 42, lineHeight: 46, letterSpacing: -1 },
  card: {
    borderRadius: Radius.xl,
    padding: Spacing.four,
    backgroundColor: Palette.backgroundRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: hexAlpha(Palette.textPrimary, 0.12),
    gap: 12,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 15 },
  identity: { flex: 1 },
  name: { fontFamily: FontFamily.serif, fontSize: 25, lineHeight: 28 },
  subtitle: { fontSize: 14.5, lineHeight: 20, marginTop: 3 },
  body: { fontSize: 14.5, lineHeight: 21 },
  commandBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: hexAlpha(Palette.textPrimary, 0.06),
    borderRadius: Radius.md,
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  command: { flex: 1, fontFamily: FontFamily.mono, fontSize: 13.5, lineHeight: 19 },
  copy: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  connect: { minHeight: 50 },
  connected: { marginTop: 6 },
  connectedLabel: { fontSize: 14, lineHeight: 20 },
  connectedRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 },
  other: { minHeight: 44, justifyContent: 'center', alignItems: 'flex-start' },
  otherText: { fontSize: 15.5, lineHeight: 22, color: Palette.accent },
});
