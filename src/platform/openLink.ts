/**
 * Opening a web address (At home on Android, D137). On Android an http(s)
 * address opens in a Custom Tab in Pocketgate's own colors, so a link reads as
 * a step out of the app and Back returns to it; anything else, and every
 * address on iOS and web, goes to the system as before. Brand colors only, no
 * Material You color (the brand guide's palette).
 */
import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';

import { dark, light } from '../core/palette';

export async function openLink(url: string, scheme: 'light' | 'dark'): Promise<void> {
  if (Platform.OS === 'android' && /^https?:\/\//i.test(url)) {
    const p = scheme === 'dark' ? dark : light;
    try {
      await WebBrowser.openBrowserAsync(url, { toolbarColor: p.bg, controlsColor: p.accent, secondaryToolbarColor: p.bg, showTitle: true, enableBarCollapsing: true });
      return;
    } catch {
      // No browser offers Custom Tabs: fall back to whatever handles the link.
    }
  }
  await Linking.openURL(url);
}
