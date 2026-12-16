import { useEffect, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View } from 'react-native';

import { unlock, useLocked } from '../platform/privacy';
import { Button } from './Button';
import { GateGlyph } from './GateGlyph';
import { font, themed } from './theme';

/**
 * Covers the whole app while it is locked (D133). Asks once on its own when it
 * appears; a cancelled or failed check leaves the cover up with Unlock to try
 * again. Nothing behind it can be read or touched until a check passes.
 */
export function LockCover() {
  const styles = useStyles();
  const locked = useLocked();
  const [busy, setBusy] = useState(false);
  const asked = useRef(false);

  const tryUnlock = () => {
    if (busy) return;
    setBusy(true);
    void unlock().finally(() => setBusy(false));
  };

  useEffect(() => {
    if (!locked) {
      asked.current = false;
      return;
    }
    if (asked.current) return;
    asked.current = true;
    tryUnlock();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locked]);

  if (!locked) return null;
  // A modal, so it sits above any sheet or modal already open, on both platforms. Back does not take it down.
  return (
    <Modal visible animationType="none" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={() => undefined}>
      <View style={styles.cover} accessibilityViewIsModal>
        <GateGlyph size={56} />
        <Text accessibilityRole="header" style={styles.title}>
          Pocketgate is locked
        </Text>
        <Button label="Unlock" busy={busy} onPress={tryUnlock} />
      </View>
    </Modal>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    cover: { flex: 1, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center', gap: 20 },
    title: { fontFamily: font.bold, fontSize: 20, color: t.text },
  }),
);
