import { CameraView, useCameraPermissions } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { Linking, Modal, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from './Button';
import { themed, font } from './theme';

/**
 * Full-screen camera that reads one QR code and hands its text back (D14).
 * The frames never leave the device; only the decoded text is passed on.
 */
export function QrScanner({ visible, onScan, onClose }: { visible: boolean; onScan(text: string): void; onClose(): void }) {
  const styles = useStyles();
  const [permission, requestPermission] = useCameraPermissions();
  const done = useRef(false);
  // One system prompt per opening. Android answers a first "Don't allow" with "may ask again", which would prompt twice in a row.
  const asked = useRef(false);

  const [declined, setDeclined] = useState(false);

  useEffect(() => {
    if (!visible) {
      asked.current = false;
      setDeclined(false);
      return;
    }
    done.current = false;
    if (permission && !permission.granted && permission.canAskAgain && !asked.current) {
      asked.current = true;
      void requestPermission().then(
        (answer) => !answer.granted && setDeclined(true),
        () => setDeclined(true),
      );
    }
  }, [visible, permission, requestPermission]);

  // Also after a "Don't allow" this opening: say why the screen is black instead of only "point the camera".
  const denied = permission !== null && !permission.granted && (!permission.canAskAgain || declined);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      // Without this an iPad or unfolded phone held sideways draws the scanner in portrait.
      supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
      onRequestClose={onClose}
    >
      <View style={styles.screen}>
        {permission?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => {
              // The camera reports the same code many times a second; take it once.
              if (done.current) return;
              done.current = true;
              onScan(data);
            }}
          />
        ) : null}
        <SafeAreaView style={styles.overlay} pointerEvents="box-none">
          <Text accessibilityRole="header" style={styles.title}>
            Scan the code on your gateway
          </Text>
          <View style={styles.frame} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          {denied ? (
            <View style={styles.card}>
              <Text style={styles.body}>Pocketgate needs the camera to read the code. Turn it on in Settings.</Text>
              <Button label="Open Settings" variant="secondary" compact onPress={() => void Linking.openSettings()} />
            </View>
          ) : (
            <Text style={styles.body}>Point the camera at the QR code that pocketgate-pair shows.</Text>
          )}
          <Button label="Cancel" variant="secondary" onPress={onClose} />
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: '#000' },
    overlay: { flex: 1, padding: 24, justifyContent: 'space-between', alignItems: 'stretch' },
    title: { fontFamily: font.bold, fontSize: 20, color: '#fff', textAlign: 'center', marginTop: 12 },
    frame: { alignSelf: 'center', width: 260, height: 260, borderRadius: 24, borderWidth: 3, borderColor: t.accent },
    body: { fontSize: 15, lineHeight: 22, color: '#fff', textAlign: 'center' },
    card: { gap: 12, padding: 16, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.6)' },
  }),
);
