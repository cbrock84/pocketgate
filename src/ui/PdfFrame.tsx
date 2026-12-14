import { StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

import { pdfNavigationAllowed } from '../core/localMedia';

/**
 * A PDF the app has written to its preview folder, shown by the system's PDF
 * view on iPhone and iPad (1.2.x). Scripts off, no cache, cookies or storage,
 * reads only the preview folder, and every navigation except the file itself
 * (and pages within it) is refused, so links in the PDF go nowhere.
 *
 * originWhitelist is "*" on purpose, as in SealedFrame: react-native-webview
 * hands any address outside the list to Linking.openURL (the browser) before
 * onShouldStartLoadWithRequest is asked, so a narrower list would let a link
 * in the PDF leave the app. Here every address reaches the refusal below.
 */
export function PdfFrame({ uri, folder, title }: { uri: string; folder: string; title: string }) {
  return (
    <WebView
      style={styles.frame}
      accessibilityLabel={title}
      source={{ uri }}
      allowingReadAccessToURL={folder}
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={(r) => pdfNavigationAllowed(r.url, uri)}
      javaScriptEnabled={false}
      javaScriptCanOpenWindowsAutomatically={false}
      setSupportMultipleWindows={false}
      allowsLinkPreview={false}
      allowsBackForwardNavigationGestures={false}
      dataDetectorTypes="none"
      geolocationEnabled={false}
      mediaCapturePermissionGrantType="deny"
      cacheEnabled={false}
      incognito
      thirdPartyCookiesEnabled={false}
      sharedCookiesEnabled={false}
      domStorageEnabled={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
    />
  );
}

const styles = StyleSheet.create({ frame: { flex: 1, backgroundColor: 'transparent' } });
