import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { mediaPreview, pdfBase64Body, previewFileName } from '../core/localMedia';

/**
 * Temporary copies of gateway files for the previews (1.2.x): PDFs for the
 * system's PDF view on iPhone and iPad, and small videos and audio for the
 * player on both. Each kind lives in its own cache folder: the PDF view may
 * read its folder and nothing else, and the player is handed one file in the
 * other. Every copy is deleted when its screen closes, and both folders are
 * emptied at launch in case the app was closed while one was open.
 */

type Folder = 'pdf-preview' | 'media-preview';

function previewDir(folder: Folder): Directory {
  return new Directory(Paths.cache, folder);
}

/** Remove every preview copy, PDF and media. Called at launch. */
export function purgePreviews(): void {
  if (Platform.OS === 'web') return;
  for (const folder of ['pdf-preview', 'media-preview'] as const) {
    try {
      const dir = previewDir(folder);
      if (dir.exists) dir.delete();
    } catch {
      // Nothing to clear, or the system already did.
    }
  }
}

let made = 0;

/** Write base64 bytes to a fresh file in one preview folder; a copy that fails partway is deleted, not left half written. */
function writeCopy(folder: Folder, name: string, ext: string, body: string): { uri: string; folder: string } {
  const dir = previewDir(folder);
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, previewFileName(name, `${Date.now().toString(36)}${++made}`, ext));
  if (file.exists) file.delete();
  file.create();
  try {
    file.writeSync(body, { encoding: 'base64' });
  } catch (e) {
    removePreview(file.uri);
    throw e;
  }
  return { uri: file.uri, folder: dir.uri };
}

/**
 * Write a PDF from a base64 data: URL to the PDF preview folder. Returns the
 * file's address and the folder's, which the view may read. Throws, writing
 * nothing, unless the bytes begin with "%PDF-", so the system's PDF view is
 * only ever handed a PDF.
 */
export function writePdfPreview(name: string, dataUrl: string): { uri: string; folder: string } {
  const body = pdfBase64Body(dataUrl);
  if (body === null) throw new Error('This file isn’t a PDF.');
  return writeCopy('pdf-preview', name, 'pdf', body);
}

/**
 * Write a video or audio file from a base64 data: URL to the media preview
 * folder, for the player. Throws, writing nothing, unless its first bytes are
 * a container this phone's player plays (see mediaPreview), whatever the file
 * is called.
 */
export function writeMediaPreview(name: string, dataUrl: string, kind: 'video' | 'audio'): string {
  const checked = mediaPreview(dataUrl, kind, name, Platform.OS);
  if (!checked.ok) throw new Error(kind === 'video' ? 'This file isn’t a video Pocketgate can play.' : 'This file isn’t audio Pocketgate can play.');
  return writeCopy('media-preview', name, checked.ext, checked.body).uri;
}

/** Delete one preview copy, if it is still there. */
export function removePreview(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The launch sweep catches anything left.
  }
}
