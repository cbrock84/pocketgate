import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { pdfBase64Body, previewFileName } from '../core/localMedia';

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

/**
 * Write a PDF from a base64 data: URL to the preview folder. Returns the file's
 * address and the folder's, which the view may read. Throws, writing nothing,
 * unless the bytes begin with "%PDF-", so the system's PDF view is only ever
 * handed a PDF; and a copy that fails partway is deleted, not left half written.
 */
export function writePdfPreview(name: string, dataUrl: string): { uri: string; folder: string } {
  const body = pdfBase64Body(dataUrl);
  if (body === null) throw new Error('This file isn’t a PDF.');
  const dir = previewDir();
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, previewFileName(name, `${Date.now().toString(36)}${++made}`));
  if (file.exists) file.delete();
  file.create();
  try {
    file.writeSync(body, { encoding: 'base64' });
  } catch (e) {
    try {
      if (file.exists) file.delete();
    } catch {
      // The launch sweep catches anything left.
    }
    throw e;
  }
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
