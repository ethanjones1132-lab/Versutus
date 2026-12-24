/** The "Find a chat" pill, on the Chats page and a Bot's chats sheet. */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon, TextField } from '@/components/ui';
import { BARE_FIELD_ON_WEB } from '@/components/ui/bare-field';
import { useTokens } from '@/hooks/use-tokens';
import { hexAlpha } from '@/lib/stage/composer-light';

export function FindPill({
  value,
  onChangeText,
  autoFocus,
  fill,
  grow,
}: {
  value: string;
  onChangeText: (text: string) => void;
  autoFocus?: boolean;
  fill: string;
  /** Share a row with another control. */
  grow?: boolean;
}) {
  const tokens = useTokens();
  const [focused, setFocused] = useState(false);
  return (
    <View
      style={[
        styles.pill,
        grow && styles.grow,
        { backgroundColor: fill, borderColor: focused ? hexAlpha(tokens.textPrimary, 0.26) : 'transparent' },
      ]}>
      <Icon name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} size={19} color="textTertiary" />
      <TextField
        value={value}
        onChangeText={onChangeText}
        autoFocus={autoFocus}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder="Find a chat"
        accessibilityLabel="Find a chat"
        returnKeyType="search"
        style={[styles.field, BARE_FIELD_ON_WEB]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 50,
    borderRadius: 25,
    borderWidth: 1,
    paddingLeft: 17,
    paddingRight: 5,
  },
  grow: { flex: 1 },
  field: {
    flex: 1,
    minWidth: 0,
    marginBottom: 0,
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingVertical: 10,
    paddingHorizontal: 4,
  },
});
