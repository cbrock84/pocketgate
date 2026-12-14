import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { parseDataUrl } from '../core/chatFiles';
import { previewFileName } from '../core/localMedia';

/**
 * Temporary copies of gateway PDFs for the preview on iPhone and iPad (1.2.x).
 * They live in their own cache folder, which the preview may read and nothing
 * else: each copy is deleted when its screen closes, and the folder is emptied
 * at launch in case the app was closed while one was open.
 */

function previewDir(): Directory {
  return new Directory(Paths.cache, 'pdf-preview');
}

/** Remove every preview copy. Called at launch. */
export function purgePdfPreviews(): void {
  if (Platform.OS === 'web') return;
  try {
    const dir = previewDir();
    if (dir.exists) dir.delete();
  } catch {
    // Nothing to clear, or the system already did.
  }
}

let made = 0;

/** Write a PDF from a data: URL to the preview folder. Returns the file's address and the folder's, which the view may read. */
export function writePdfPreview(name: string, dataUrl: string): { uri: string; folder: string } {
  const parsed = parseDataUrl(dataUrl);
  if (!parsed) throw new Error('The gateway sent the file in a form Pocketgate can’t read.');
  const dir = previewDir();
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, previewFileName(name, `${Date.now().toString(36)}${++made}`));
  if (file.exists) file.delete();
  file.create();
  if (parsed.base64) file.writeSync(parsed.body, { encoding: 'base64' });
  else file.writeSync(decodeURIComponent(parsed.body));
  return { uri: file.uri, folder: dir.uri };
}

/** Delete one preview copy, if it is still there. */
export function removePdfPreview(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The launch sweep catches anything left.
  }
}
