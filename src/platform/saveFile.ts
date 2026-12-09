import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

/**
 * Save a copy of a gateway file (1.2 Files): write it to the app's cache and
 * open the share sheet, where the person picks Save to Files or another app.
 * The copy shares the exports folder, so it is cleared at launch with them.
 */
export async function saveCopy(name: string, dataUrl: string): Promise<void> {
  const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error('The gateway sent the file in a form Pocketgate can’t read.');
  const mime = m[1] || 'application/octet-stream';
  const base64 = m[2] !== undefined;
  const body = m[3] ?? '';
  const safeName = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'file';
  if (Platform.OS === 'web') {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = safeName;
    a.click();
    return;
  }
  const dir = new Directory(Paths.cache, 'exports');
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, safeName);
  if (file.exists) file.delete();
  file.create();
  if (base64) file.writeSync(body, { encoding: 'base64' });
  else file.writeSync(decodeURIComponent(body));
  if (!(await Sharing.isAvailableAsync())) throw new Error('This device has no share sheet for files.');
  await Sharing.shareAsync(file.uri, { mimeType: mime, dialogTitle: safeName });
}
