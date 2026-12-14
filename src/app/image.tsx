import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { Alert, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { heldImage, releaseImage } from '../ui/imageHandoff';
import { haptic } from '../ui/haptics';
import { CloseIcon } from '../ui/Icons';
import { useReduceMotion } from '../ui/motion';
import { font } from '../ui/theme';
import { ZoomableImage } from '../ui/ZoomableImage';

/**
 * One picture, full screen (1.2.x). Pinch or double-tap to zoom, drag to look
 * around, drag down at 1x to close. The picture comes from memory by a short id
 * (src/ui/imageHandoff.ts), never from the network.
 */
export default function ImageViewer() {
  const insets = useSafeAreaInsets();
  const reduceMotion = useReduceMotion();
  const { id } = useLocalSearchParams<{ id: string }>();
  // Read once: the picture stays for as long as this screen is open, even after it is released.
  const [image] = useState(() => heldImage(id));
  const [broken, setBroken] = useState(false);
  const [saving, setSaving] = useState(false);
  const fade = useRef(new Animated.Value(1)).current;
  const closed = useRef(false);

  useEffect(() => () => releaseImage(id), [id]);

  const close = () => {
    if (closed.current) return;
    closed.current = true;
    router.back();
  };

  const save = () => {
    if (!image?.save || saving) return;
    haptic.tap();
    setSaving(true);
    image
      .save()
      .catch((e: Error) => Alert.alert('Couldn’t save a copy', e.message))
      .finally(() => setSaving(false));
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.backdrop, { opacity: fade }]} />
      {image && !broken ? (
        <ZoomableImage uri={image.uri} label={image.label} reduceMotion={reduceMotion} fade={fade} onClose={close} onError={() => setBroken(true)} />
      ) : (
        <View style={styles.message}>
          <Text style={styles.messageText}>
            {image ? 'This picture didn’t load here. Some formats, such as HEIC on Android, can’t be shown.' : 'This picture is no longer open. Go back and open it again.'}
          </Text>
        </View>
      )}
      <Animated.View style={[styles.bar, { top: insets.top + 4, opacity: fade }]} pointerEvents="box-none">
        <Pressable accessibilityRole="button" accessibilityLabel="Close picture" onPress={close} hitSlop={4} style={({ pressed }) => [styles.round, pressed && styles.pressed]}>
          <CloseIcon color="#FFFFFF" />
        </Pressable>
        {image?.save ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save a copy"
            accessibilityState={{ busy: saving }}
            onPress={save}
            style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
          >
            <Text style={styles.pillText}>{saving ? 'Saving…' : 'Save a copy'}</Text>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: 'transparent' },
  backdrop: { backgroundColor: '#000000' },
  bar: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(40,40,44,0.72)' },
  pill: { minHeight: 44, paddingHorizontal: 16, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(40,40,44,0.72)' },
  pillText: { fontFamily: font.semibold, fontSize: 15, color: '#FFFFFF' },
  pressed: { opacity: 0.7 },
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  messageText: { fontSize: 16, lineHeight: 23, color: '#FFFFFF', textAlign: 'center' },
});
