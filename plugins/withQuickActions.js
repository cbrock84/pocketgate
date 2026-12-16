// D96: Home Screen quick actions on Android, static only: New chat and Needs you.
//
// Static shortcuts (res/xml/shortcuts.xml, named by the main activity's
// android.app.shortcuts meta-data) name no chat, so nothing about the person's
// chats reaches the launcher. Each opens a pocketgate://quick link in the app,
// which the router sends to src/app/quick.tsx like any other link, so the same
// checks apply as to a link from another app (D52): it only navigates.
//
// iOS declares the same two items in app.json (ios.infoPlist
// UIApplicationShortcutItems); modules/pocketgate-keys hands the chosen one to
// JavaScript. scripts/check-ui.mts checks both lists against src/core/quickActions.ts.
//
// D136: Android 13 and later add a third, "New chat by voice" (dictation needs
// Android 13, D65). It lives in res/xml-v33/shortcuts.xml, which the system picks
// over res/xml on those versions, so older phones never see a shortcut that
// cannot work.
//
// Icons are Material Design icons (edit, notifications, mic), Apache License 2.0.
const { withAndroidManifest, withDangerousMod, withStringsXml, AndroidConfig } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const SHORTCUTS = [
  {
    id: 'new-chat',
    label: 'New chat',
    url: 'pocketgate://quick?a=new-chat',
    path: 'M3,17.25V21h3.75L17.81,9.94l-3.75,-3.75L3,17.25zM20.71,7.04c0.39,-0.39 0.39,-1.02 0,-1.41l-2.34,-2.34c-0.39,-0.39 -1.02,-0.39 -1.41,0l-1.83,1.83 3.75,3.75 1.83,-1.83z',
  },
  {
    id: 'needs-you',
    label: 'Needs you',
    url: 'pocketgate://quick?a=needs-you',
    path: 'M12,22c1.1,0 2,-0.9 2,-2h-4c0,1.1 0.89,2 2,2zM18,16v-5c0,-3.07 -1.64,-5.64 -4.5,-6.32V4c0,-0.83 -0.67,-1.5 -1.5,-1.5s-1.5,0.67 -1.5,1.5v0.68C7.63,5.36 6,7.92 6,11v5l-2,2v1h16v-1l-2,-2z',
  },
];

const VOICE = {
  id: 'new-chat-voice',
  label: 'New chat by voice',
  url: 'pocketgate://quick?a=new-chat-voice',
  path: 'M12,14c1.66,0 2.99,-1.34 2.99,-3L15,5c0,-1.66 -1.34,-3 -3,-3S9,3.34 9,5v6c0,1.66 1.34,3 3,3zM17.3,11c0,3 -2.54,5.1 -5.3,5.1S6.7,14 6.7,11H5c0,3.41 2.72,6.23 6,6.72V21h2v-3.28c3.28,-0.48 6,-3.3 6,-6.72h-1.7z',
};
/** Android 13 and later (res/xml-v33): the static two plus voice. */
const SHORTCUTS_V33 = [...SHORTCUTS, VOICE];

const res = (id) => `quick_${id.replace(/-/g, '_')}`;

function shortcutsXml(pkg, list = SHORTCUTS) {
  const items = list.map(
    (s) => `  <shortcut
    android:shortcutId="${s.id}"
    android:enabled="true"
    android:icon="@drawable/${res(s.id)}"
    android:shortcutShortLabel="@string/${res(s.id)}">
    <intent
      android:action="android.intent.action.VIEW"
      android:targetPackage="${pkg}"
      android:targetClass="${pkg}.MainActivity"
      android:data="${s.url}" />
  </shortcut>`,
  );
  return `<?xml version="1.0" encoding="utf-8"?>\n<shortcuts xmlns:android="http://schemas.android.com/apk/res/android">\n${items.join('\n')}\n</shortcuts>\n`;
}

function iconXml(pathData) {
  return `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
  android:width="24dp"
  android:height="24dp"
  android:viewportWidth="24"
  android:viewportHeight="24">
  <path android:fillColor="#FF17132E" android:pathData="${pathData}" />
</vector>
`;
}

function withShortcutFiles(config) {
  return withDangerousMod(config, [
    'android',
    (c) => {
      const pkg = c.android && c.android.package;
      if (!pkg) throw new Error('withQuickActions needs expo.android.package in app.json to name the activity a shortcut opens.');
      const resDir = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res');
      fs.mkdirSync(path.join(resDir, 'xml'), { recursive: true });
      fs.mkdirSync(path.join(resDir, 'drawable'), { recursive: true });
      fs.writeFileSync(path.join(resDir, 'xml/shortcuts.xml'), shortcutsXml(pkg));
      fs.mkdirSync(path.join(resDir, 'xml-v33'), { recursive: true });
      fs.writeFileSync(path.join(resDir, 'xml-v33/shortcuts.xml'), shortcutsXml(pkg, SHORTCUTS_V33));
      for (const s of SHORTCUTS_V33) fs.writeFileSync(path.join(resDir, `drawable/${res(s.id)}.xml`), iconXml(s.path));
      return c;
    },
  ]);
}

function withShortcutStrings(config) {
  return withStringsXml(config, (c) => {
    for (const s of SHORTCUTS_V33) {
      c.modResults = AndroidConfig.Strings.setStringItem([{ $: { name: res(s.id), translatable: 'false' }, _: s.label }], c.modResults);
    }
    return c;
  });
}

function withShortcutMeta(config) {
  return withAndroidManifest(config, (c) => {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults);
    activity['meta-data'] = (activity['meta-data'] || []).filter((m) => m.$['android:name'] !== 'android.app.shortcuts');
    activity['meta-data'].push({ $: { 'android:name': 'android.app.shortcuts', 'android:resource': '@xml/shortcuts' } });
    return c;
  });
}

module.exports = function withQuickActions(config) {
  return withShortcutMeta(withShortcutStrings(withShortcutFiles(config)));
};
module.exports.SHORTCUTS = SHORTCUTS;
module.exports.SHORTCUTS_V33 = SHORTCUTS_V33;
