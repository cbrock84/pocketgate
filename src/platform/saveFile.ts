import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { parseDataUrl } from '../core/chatFiles';

/**
 * Save a copy of a gateway file (1.2 Files): write it to the app's cache and
 * open the share sheet, where the person picks Save to Files or another app.
 * The copy shares the exports folder, so it is cleared at launch with them.
 */
export async function saveCopy(name: string, dataUrl: string): Promise<void> {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) throw new Error('The gateway sent the file in a form Pocketgate can’t read.');
  const { mime, base64, body } = parsed;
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
