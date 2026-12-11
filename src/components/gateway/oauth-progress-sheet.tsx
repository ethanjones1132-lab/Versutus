import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { BaseSheet, Button, Text } from '@/components/ui';
import { Spacing } from '@/constants/tokens';
import { haptics } from '@/lib/haptics';

/**
 * The sheet's open action and its honest failure state.
 *
 * `WebBrowser.openBrowserAsync` rejects when the platform refuses the launch
 * (no browser to handle the tab, a blocked popup on web, a presentation
 * failure on iOS). The rejection used to be discarded, so the tap looked like
 * it did nothing while the Gate kept waiting. The authorization URL survives a
 * failed launch — reopening it only re-presents the pending attempt — so the
 * same link is safe to retry, and the copy action hands the whole link over for
 * a browser the in-app sheet cannot start.
 *
 * The failure copy names neither the URL nor the rejection text: the URL is
 * already displayed, and a raw rejection can echo request details.
 */
function OpenAuthorizationAction({ authorizationUrl }: { authorizationUrl: string }) {
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  const copyLink = async () => {
    try {
      // A partial link is worse than none: only claim the copy the clipboard
      // accepted (web resolves false when the API refuses).
      if (!(await Clipboard.setStringAsync(authorizationUrl))) return;
      setCopied(true);
      await haptics.success();
    } catch {
      // Clipboard refused: the link is still on screen to select by hand.
    }
  };

  return (
    <View style={styles.action}>
      {failed ? (
        <Text variant="caption" color="statusDisconnected">
          The browser did not open. Try again, or copy the link and open it in a browser yourself.
        </Text>
      ) : null}
      <Button
        label={failed ? 'Try again' : 'Open in browser'}
        accessibilityHint={
          failed
            ? 'Retries opening the authorization page in the browser'
            : 'Opens the authorization page in the browser'
        }
        onPress={() => {
          setFailed(false);
          void WebBrowser.openBrowserAsync(authorizationUrl).catch(() => {
            setFailed(true);
          });
        }}
      />
      {failed ? (
        <Button
          label={copied ? 'Link copied' : 'Copy link'}
          variant="secondary"
          onPress={() => {
            void copyLink();
          }}
        />
      ) : null}
    </View>
  );
}

export function OauthProgressSheet({
  visible,
  message,
  authorizationUrl,
  onRetry,
  onClose,
}: {
  visible: boolean;
  message: string;
  authorizationUrl?: string;
  /** Offered when polling stopped at its failure bound; resumes the wait. */
  onRetry?: () => void;
  onClose: () => void;
}) {
  return (
    <BaseSheet visible={visible} onClose={onClose}>
      <View style={styles.body}>
        <Text variant="title">Authorizing</Text>
        <Text variant="body">{message}</Text>
        {authorizationUrl ? (
          <>
            <Text variant="caption" color="tertiary" numberOfLines={3} selectable>
              {authorizationUrl}
            </Text>
            {/* A new link starts from a clean action: the key remounts it, so a
                failure on the previous link cannot label the next one. */}
            <OpenAuthorizationAction key={authorizationUrl} authorizationUrl={authorizationUrl} />
          </>
        ) : null}
        {onRetry ? <Button label="Retry" onPress={onRetry} /> : null}
      </View>
    </BaseSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: Spacing.two,
  },
  action: {
    gap: Spacing.two,
  },
});
