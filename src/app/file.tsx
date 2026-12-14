import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fileKind, formatSize, splitRel, type FileContent } from '../core/chatFiles';
import { decodedDataUrlBytes, MEDIA_PREVIEW_MAX_BYTES, mediaPreview, pdfBase64Body, PDF_PREVIEW_MAX_BYTES } from '../core/localMedia';
import { useGateway } from '../platform/GatewayProvider';
import { removePreview, writeMediaPreview, writePdfPreview } from '../platform/previewCopies';
import { saveCopy } from '../platform/saveFile';
import { haptic } from '../ui/haptics';
import { holdImage } from '../ui/imageHandoff';
import { Markdown } from '../ui/Markdown';
import { MediaPlayer } from '../ui/MediaPlayer';
import { PdfFrame } from '../ui/PdfFrame';
import { font, mono, radius, themed } from '../ui/theme';

/** Longest text shown at once; the rest is a tap away in Save a copy. */
const SHOW_CHARS = 60_000;

type Loaded =
  | { kind: 'content'; content: FileContent }
  | { kind: 'image'; uri: string }
  | { kind: 'pdf'; uri: string; folder: string }
  | { kind: 'media'; uri: string; audio: boolean }
  | { kind: 'too-large'; size: number }
  | { kind: 'android-pdf' }
  | { kind: 'not-pdf' }
  /** Named as video or audio, but the bytes are something else. */
  | { kind: 'not-media'; audio: boolean }
  /** A real video or audio file this phone's player can't play (WebM or Ogg on iPhone). */
  | { kind: 'media-platform'; audio: boolean }
  | { kind: 'error'; message: string };

/**
 * One file from the chat's folder (1.2), read-only. Markdown reads as Markdown,
 * code as code, pictures as pictures (tap for full screen), PDFs in the
 * system's PDF view on iPhone and iPad, small videos and audio in the system's
 * player (1.2.x); anything else offers Save a copy.
 */
export default function FileViewer() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { id, rel } = useLocalSearchParams<{ id: string; rel: string }>();
  const gateway = useGateway();
  const { name, parent } = splitRel(rel ?? '');
  const kind = fileKind(name);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [saving, setSaving] = useState(false);
  const canSave = typeof gateway.fileDataUrl === 'function';
  // The preview copy of a PDF, video or audio file, deleted when this screen closes.
  const previewCopy = useRef<string | null>(null);

  useEffect(() => {
    let live = true;
    const fail = (e: Error) => live && setLoaded({ kind: 'error', message: e.message || 'The gateway didn’t send this file.' });
    if (!rel) {
      setLoaded({ kind: 'error', message: 'No file was named.' });
    } else if (kind === 'image' && gateway.fileDataUrl) {
      gateway.fileDataUrl(id, rel).then((uri) => live && setLoaded({ kind: 'image', uri }), fail);
    } else if (kind === 'pdf' && Platform.OS === 'ios' && gateway.fileDataUrl) {
      gateway.fileDataUrl(id, rel).then((url) => {
        if (!live) return;
        const size = decodedDataUrlBytes(url);
        if (size === null) return fail(new Error('The gateway sent the file in a form Pocketgate can’t read.'));
        // Only bytes that begin with %PDF- go to the system's PDF view, whatever the file is called.
        if (pdfBase64Body(url) === null) return setLoaded({ kind: 'not-pdf' });
        if (size > PDF_PREVIEW_MAX_BYTES) return setLoaded({ kind: 'too-large', size });
        try {
          const copy = writePdfPreview(name, url);
          previewCopy.current = copy.uri;
          setLoaded({ kind: 'pdf', ...copy });
        } catch (e) {
          fail(e as Error);
        }
      }, fail);
    } else if ((kind === 'video' || kind === 'audio') && Platform.OS !== 'web' && gateway.fileDataUrl) {
      const audio = kind === 'audio';
      gateway.fileDataUrl(id, rel).then((url) => {
        if (!live) return;
        const size = decodedDataUrlBytes(url);
        if (size === null) return fail(new Error('The gateway sent the file in a form Pocketgate can’t read.'));
        // The first bytes decide, not the name: only a real video or audio container reaches the player.
        const checked = mediaPreview(url, kind, name, Platform.OS);
        if (!checked.ok) return setLoaded({ kind: checked.reason === 'platform' ? 'media-platform' : 'not-media', audio });
        if (size > MEDIA_PREVIEW_MAX_BYTES) return setLoaded({ kind: 'too-large', size });
        try {
          const uri = writeMediaPreview(name, url, kind);
          previewCopy.current = uri;
          setLoaded({ kind: 'media', uri, audio });
        } catch (e) {
          fail(e as Error);
        }
      }, fail);
    } else if (kind === 'pdf' && Platform.OS === 'android') {
      setLoaded({ kind: 'android-pdf' });
    } else if (kind === 'pdf' || kind === 'video' || kind === 'audio') {
      setLoaded({ kind: 'content', content: { kind: 'binary', size: 0, mime: '' } });
    } else if (gateway.readFile) {
      gateway.readFile(id, rel).then((content) => live && setLoaded({ kind: 'content', content }), fail);
    } else {
      setLoaded({ kind: 'error', message: 'This gateway doesn’t share its files.' });
    }
    return () => {
      live = false;
      if (previewCopy.current) removePreview(previewCopy.current);
      previewCopy.current = null;
    };
  }, [gateway, id, rel, kind, name]);

  const save = () => {
    if (!gateway.fileDataUrl || !rel || saving) return;
    haptic.tap();
    setSaving(true);
    gateway
      .fileDataUrl(id, rel)
      .then((url) => saveCopy(name, url))
      .catch((e: Error) => Alert.alert('Couldn’t save a copy', e.message))
      .finally(() => setSaving(false));
  };

  return (
    <View style={[styles.flex, { paddingTop: Platform.OS === 'ios' ? 0 : insets.top }]}>
      <View style={styles.bar}>
        <View style={styles.barText}>
          <Text accessibilityRole="header" numberOfLines={1} style={styles.barTitle}>
            {name || 'File'}
          </Text>
          <Text numberOfLines={1} style={[styles.sub, mono]}>
            {parent || 'Chat folder'}
          </Text>
        </View>
        {canSave ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Save a copy" accessibilityState={{ busy: saving }} onPress={save} style={styles.barButton}>
            <Text style={styles.barLink}>{saving ? 'Saving…' : 'Save'}</Text>
          </Pressable>
        ) : null}
        <Pressable accessibilityRole="button" accessibilityLabel="Close file" onPress={() => router.back()} style={styles.barButton}>
          <Text style={styles.barLink}>Done</Text>
        </Pressable>
      </View>
      <Body loaded={loaded} kind={kind} name={name} bottom={insets.bottom} onSave={canSave ? save : undefined} />
    </View>
  );
}

function Body({ loaded, kind, name, bottom, onSave }: { loaded: Loaded | null; kind: ReturnType<typeof fileKind>; name: string; bottom: number; onSave?: () => void }) {
  const styles = useStyles();
  if (!loaded) return <ActivityIndicator style={styles.spinner} />;
  if (loaded.kind === 'error') return <Text style={[styles.sub, styles.pad]}>{loaded.message}</Text>;
  if (loaded.kind === 'image') {
    return (
      <View style={[styles.flex, styles.pad, { paddingBottom: bottom + 16 }]}>
        <ImageView uri={loaded.uri} name={name} canSave={!!onSave} onSave={onSave} />
      </View>
    );
  }
  if (loaded.kind === 'pdf') {
    return (
      <View style={[styles.flex, { paddingBottom: bottom }]}>
        <PdfFrame uri={loaded.uri} folder={loaded.folder} title={name || 'PDF'} />
      </View>
    );
  }
  if (loaded.kind === 'media') {
    return (
      <View style={[styles.flex, loaded.audio && styles.pad, { paddingBottom: bottom }]}>
        <MediaPlayer uri={loaded.uri} title={name || (loaded.audio ? 'Audio' : 'Video')} audio={loaded.audio} />
      </View>
    );
  }
  if (
    loaded.kind === 'too-large' ||
    loaded.kind === 'android-pdf' ||
    loaded.kind === 'not-pdf' ||
    loaded.kind === 'not-media' ||
    loaded.kind === 'media-platform'
  ) {
    const what = 'audio' in loaded && loaded.audio ? 'audio' : 'video';
    return (
      <View style={[styles.pad, styles.binary]}>
        <Text style={styles.body}>
          {loaded.kind === 'too-large'
            ? `Too large to preview here (${formatSize(loaded.size)}). Save a copy to open it.`
            : loaded.kind === 'not-pdf'
              ? 'This file isn’t a PDF. Save a copy to open it.'
              : loaded.kind === 'not-media'
                ? `This file isn’t ${what === 'audio' ? 'audio' : 'a video'} Pocketgate can play. Save a copy to open it.`
                : loaded.kind === 'media-platform'
                  ? `This kind of ${what} doesn’t play on ${Platform.OS === 'ios' ? 'iPhone and iPad' : 'this phone'}. Save a copy to open it.`
                  : 'PDF preview is on iPhone and iPad. Save a copy to open it.'}
        </Text>
        {onSave ? (
          <Pressable accessibilityRole="button" onPress={onSave} style={({ pressed }) => [styles.button, pressed && { opacity: 0.7 }]}>
            <Text style={styles.buttonText}>Save a copy</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  const c = loaded.content;
  if (c.kind === 'binary') {
    return (
      <View style={[styles.pad, styles.binary]}>
        <Text style={styles.body}>Pocketgate can’t show this kind of file{c.size ? ` (${formatSize(c.size)})` : ''}.</Text>
        {onSave ? (
          <Pressable accessibilityRole="button" onPress={onSave} style={({ pressed }) => [styles.button, pressed && { opacity: 0.7 }]}>
            <Text style={styles.buttonText}>Save a copy</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  const clipped = c.text.length > SHOW_CHARS;
  const text = clipped ? c.text.slice(0, SHOW_CHARS) : c.text;
  const cut = clipped || c.truncated ? (
    <Text style={styles.sub}>Showing the start of this file{c.size ? ` (${formatSize(c.size)} in all)` : ''}. Save a copy for the rest.</Text>
  ) : null;
  if (kind === 'markdown') {
    return (
      <ScrollView style={styles.flex} contentContainerStyle={[styles.pad, { paddingBottom: bottom + 24, gap: 12 }]}>
        <Markdown text={text} />
        {cut}
      </ScrollView>
    );
  }
  return (
    <ScrollView style={styles.flex} contentContainerStyle={[styles.pad, { paddingBottom: bottom + 24, gap: 12 }]}>
      <ScrollView horizontal style={styles.code} contentContainerStyle={styles.codeInner}>
        <Text selectable style={[styles.codeText, mono]}>{text}</Text>
      </ScrollView>
      {cut}
    </ScrollView>
  );
}

function ImageView({ uri, name, canSave, onSave }: { uri: string; name: string; canSave: boolean; onSave?: () => void }) {
  const styles = useStyles();
  const [broken, setBroken] = useState(false);
  if (broken) {
    return (
      <View style={styles.binary}>
        <Text style={styles.body}>This picture didn’t load here. Some formats, such as HEIC on Android, can’t be shown.</Text>
        {onSave ? (
          <Pressable accessibilityRole="button" onPress={onSave} style={({ pressed }) => [styles.button, pressed && { opacity: 0.7 }]}>
            <Text style={styles.buttonText}>Save a copy</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  const open = () => {
    // The picture goes by a short id, not in the route: a data URL can be megabytes.
    const id = holdImage({
      uri,
      label: name ? `Picture ${name}` : 'Picture from the chat’s folder',
      save: canSave ? () => saveCopy(name || 'picture', uri) : undefined,
    });
    if (!id) {
      Alert.alert('This picture can’t open full screen.');
      return;
    }
    haptic.tap();
    router.push({ pathname: '/image', params: { id } });
  };
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={name ? `Picture ${name}` : 'Picture from the chat’s folder'}
      accessibilityHint="Opens it full screen"
      onPress={open}
      style={styles.flex}
    >
      <Image accessibilityIgnoresInvertColors source={{ uri }} resizeMode="contain" onError={() => setBroken(true)} style={styles.flex} />
    </Pressable>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    bar: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 16, paddingRight: 8, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border },
    barText: { flex: 1, gap: 2 },
    barTitle: { fontFamily: font.semibold, fontSize: 17, color: t.text },
    barButton: { minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
    barLink: { fontFamily: font.semibold, fontSize: 16, color: t.link },
    sub: { fontSize: 13, lineHeight: 19, color: t.muted },
    body: { fontSize: 16, lineHeight: 23, color: t.text },
    pad: { padding: 16 },
    spinner: { paddingVertical: 32 },
    binary: { gap: 16, alignItems: 'flex-start' },
    button: { minHeight: 44, paddingHorizontal: 18, borderRadius: radius.button, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center' },
    buttonText: { fontFamily: font.semibold, fontSize: 16, color: t.primaryText },
    code: { backgroundColor: t.codeBg, borderRadius: radius.card, borderWidth: 1, borderColor: t.codeBorder },
    codeInner: { padding: 14 },
    codeText: { fontSize: 13, lineHeight: 19, color: t.codeText },
  }),
);
