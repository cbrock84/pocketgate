// D63: keep Google ML Kit out of the Android build.
//
// expo-camera links ML Kit's barcode and document scanners on Android, and ML Kit
// sends diagnostics and usage data to Google (developers.google.com/ml-kit/android-data-disclosure).
// Pocketgate says it talks only to the person's own server, so Android pairs by pasting
// the code instead of scanning it. iOS scans with Apple's own framework and is unaffected,
// which is why this touches only Android: Gradle properties and the merged manifest.
// The Gradle keys work only because package.json builds expo-camera from source
// (expo.autolinking.android.buildFromSource); the prebuilt AAR always links ML Kit.
//
// List this plugin before expo-camera in app.json: expo-camera's own plugin otherwise
// removes the barcode key again.
const { withGradleProperties, withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

const KEYS = ['expo.camera.barcode-scanner-enabled', 'expo.camera.document-scanner-enabled'];
// expo-camera's library manifest asks Play services to download the ML Kit scanner UI module.
const MLKIT_META = 'com.google.mlkit.vision.DEPENDENCIES';

function withNoMlKitGradle(config) {
  return withGradleProperties(config, (c) => {
    for (const key of KEYS) {
      c.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(c.modResults, key, 'false');
    }
    return c;
  });
}

function withNoMlKitMeta(config) {
  return withAndroidManifest(config, (c) => {
    const manifest = c.modResults.manifest;
    manifest.$ = manifest.$ || {};
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] || 'http://schemas.android.com/tools';
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    app['meta-data'] = (app['meta-data'] || []).filter((m) => m.$['android:name'] !== MLKIT_META);
    app['meta-data'].push({ $: { 'android:name': MLKIT_META, 'tools:node': 'remove' } });
    return c;
  });
}

module.exports = function withAndroidNoMlKit(config) {
  return withNoMlKitMeta(withNoMlKitGradle(config));
};
