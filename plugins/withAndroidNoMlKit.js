// D63: keep Google ML Kit out of the Android build.
//
// expo-camera links ML Kit's barcode and document scanners on Android, and ML Kit
// sends diagnostics and usage data to Google (developers.google.com/ml-kit/android-data-disclosure).
// Pocketgate says it talks only to the person's own server, so Android pairs by pasting
// the code instead of scanning it. iOS scans with Apple's own framework and is unaffected,
// which is why this sets only the Android Gradle properties and leaves the Podfile alone.
const { withGradleProperties, AndroidConfig } = require('expo/config-plugins');

const KEYS = ['expo.camera.barcode-scanner-enabled', 'expo.camera.document-scanner-enabled'];

module.exports = function withAndroidNoMlKit(config) {
  return withGradleProperties(config, (c) => {
    for (const key of KEYS) {
      c.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(c.modResults, key, 'false');
    }
    return c;
  });
};
