import { StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';

import { allowedPageUrl } from '../core/sealedPage';

/**
 * The sealed view on iPhone, iPad and Android: the page's own policy blocks the
 * network, this view refuses every navigation, opens no windows, reads no files
 * and has no message bridge (no onMessage), so a page cannot reach the app.
 */
export function SealedFrame({ html, title }: { html: string; title: string }) {
  return (
    <WebView
      style={styles.frame}
      accessibilityLabel={title}
      source={{ html, baseUrl: 'about:blank' }}
      originWhitelist={['about:*']}
      onShouldStartLoadWithRequest={(r) => allowedPageUrl(r.url)}
      javaScriptEnabled
      javaScriptCanOpenWindowsAutomatically={false}
      setSupportMultipleWindows={false}
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      allowsLinkPreview={false}
      allowsBackForwardNavigationGestures={false}
      geolocationEnabled={false}
      mediaCapturePermissionGrantType="deny"
      mixedContentMode="never"
      cacheEnabled={false}
      incognito
      thirdPartyCookiesEnabled={false}
      sharedCookiesEnabled={false}
      domStorageEnabled={false}
      textInteractionEnabled
    />
  );
}

const styles = StyleSheet.create({ frame: { flex: 1, backgroundColor: 'transparent' } });
