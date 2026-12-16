// D134: Pocketgate as a share target on Android. "Share" from another app offers
// Pocketgate for text, links, images, PDFs and text files: the kinds the composer
// sends well (D21). Not */*: an app that offers itself for every kind of file
// clutters every share sheet for files it would refuse.
//
// modules/pocketgate-android reads the shared items once and hands them to
// src/app/share.tsx, which puts them in a chat's composer as a draft. Nothing is
// ever sent from a share.
const { withAndroidManifest, AndroidConfig } = require('expo/config-plugins');

const MIME_TYPES = ['text/*', 'image/*', 'application/pdf', 'application/json'];
const ACTIONS = ['android.intent.action.SEND', 'android.intent.action.SEND_MULTIPLE'];

function filterFor(action) {
  return {
    $: { 'android:label': 'Pocketgate' },
    action: [{ $: { 'android:name': action } }],
    category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
    data: MIME_TYPES.map((t) => ({ $: { 'android:mimeType': t } })),
  };
}

const isShareFilter = (f) => (f.action || []).some((a) => ACTIONS.includes(a.$['android:name']));

module.exports = function withShareTarget(config) {
  return withAndroidManifest(config, (c) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults);
    activity['intent-filter'] = (activity['intent-filter'] || []).filter((f) => !isShareFilter(f));
    for (const action of ACTIONS) activity['intent-filter'].push(filterFor(action));
    return c;
  });
};
module.exports.MIME_TYPES = MIME_TYPES;
