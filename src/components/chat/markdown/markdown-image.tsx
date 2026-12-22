import { Image } from 'expo-image';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text as RNText, View } from 'react-native';

import { FontFamily, Palette, Spacing } from '@/constants/tokens';

import { classifyImage } from './image-source';

/**
 * How the open thread reads a picture that is a file on the PC. Null where
 * there is no agent folder to read from; the file is then only named.
 */
export const MarkdownImageContext = createContext<((path: string) => Promise<string>) | null>(null);

export function MarkdownImageProvider({ load, children }: { load: ((path: string) => Promise<string>) | null; children: ReactNode }) {
  return <MarkdownImageContext.Provider value={load}>{children}</MarkdownImageContext.Provider>;
}

function Note({ text }: { text: string }) {
  return <RNText style={styles.note}>{text}</RNText>;
}

function Picture({ uri, alt }: { uri: string; alt: string }) {
  const [ratio, setRatio] = useState(16 / 9);
  const [failed, setFailed] = useState(false);
  if (failed) return <Note text={`Could not show the picture${alt ? `: ${alt}` : '.'}`} />;
  return (
    <Image
      source={{ uri }}
      accessibilityLabel={alt || 'Picture in the reply'}
      contentFit="contain"
      onLoad={({ source }) => {
        if (source.width > 0 && source.height > 0) setRatio(source.width / source.height);
      }}
      onError={() => setFailed(true)}
      style={[styles.picture, { aspectRatio: ratio }]}
    />
  );
}

function PcPicture({ path, alt }: { path: string; alt: string }) {
  const load = useContext(MarkdownImageContext);
  const [result, setResult] = useState<{ path: string; uri?: string; error?: string }>({ path });
  useEffect(() => {
    if (!load) return undefined;
    let current = true;
    load(path).then(
      (uri) => current && setResult({ path, uri }),
      (error: unknown) => current && setResult({ path, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      current = false;
    };
  }, [load, path]);

  if (!load) return <Note text={`Picture on your PC: ${path}`} />;
  // A result for another path is a stale one: this view was reused.
  if (result.path === path && result.uri) return <Picture uri={result.uri} alt={alt} />;
  if (result.path === path && result.error) return <Note text={`${path}: ${result.error}`} />;
  return <Note text={`Loading picture: ${path}`} />;
}

/**
 * A picture in a reply. One from the web is fetched only on a tap: loading it
 * unasked would let a reply make the phone send whatever is in its address.
 */
export function MarkdownImage({ src, alt }: { src: string; alt: string }) {
  const source = classifyImage(src);
  const [allowed, setAllowed] = useState<string | null>(null);

  if (source.kind === 'data') return <Picture uri={source.uri} alt={alt} />;
  if (source.kind === 'file') return <PcPicture path={source.path} alt={alt} />;
  if (source.kind === 'unsupported') return <Note text={`Picture not shown${alt ? `: ${alt}` : '.'}`} />;
  if (allowed === source.uri) return <Picture uri={source.uri} alt={alt} />;
  return (
    <Pressable accessibilityRole="button" onPress={() => setAllowed(source.uri)} style={styles.ask}>
      <View>
        <RNText style={styles.askTitle}>{`Load picture from ${source.host}`}</RNText>
        <RNText style={styles.note} numberOfLines={2}>{source.uri}</RNText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  picture: {
    width: '100%',
    minWidth: 220,
    maxHeight: 420,
    borderRadius: 8,
    backgroundColor: Palette.backgroundInset,
  },
  ask: {
    borderRadius: 8,
    padding: Spacing.three - 4,
    backgroundColor: Palette.backgroundInset,
  },
  askTitle: {
    fontFamily: FontFamily.sansSemiBold,
    fontSize: 14,
    lineHeight: 20,
    color: Palette.accent,
  },
  note: {
    fontFamily: FontFamily.sansRegular,
    fontSize: 13,
    lineHeight: 18,
    color: Palette.textTertiary,
  },
});
