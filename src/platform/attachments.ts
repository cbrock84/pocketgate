import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';

import { admit, MAX_ATTACHMENT_BYTES, plainFileName, sizeLabel, type Admitted } from '../core/attachmentRules';

export type Picked = Admitted | { ok: false; reason: null };

const cancelled: Picked = { ok: false, reason: null };

/**
 * A photo from the library. The system picker runs out of process, so this
 * needs no photo permission and the app never sees the rest of the library.
 */
export async function pickPhoto(alreadyAttached: number): Promise<Picked> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.7, exif: false });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return cancelled;
    if (!asset.base64) return { ok: false, reason: 'That photo could not be read.' };
    return admit({ name: asset.fileName ?? 'photo.jpg', mime: asset.mimeType ?? 'image/jpeg', base64: asset.base64 }, alreadyAttached);
  } catch {
    return { ok: false, reason: 'That photo could not be read.' };
  }
}

/**
 * Any file from Files. The size is checked before the file is read, so a huge
 * pick is refused instead of loaded into memory, and the cache copy the picker
 * makes is deleted once read, so sent files do not pile up on the device.
 */
export async function pickFile(alreadyAttached: number): Promise<Picked> {
  let copy: File | null = null;
  try {
    const result = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true, base64: false });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return cancelled;
    const name = plainFileName(asset.name);
    copy = new File(asset.uri);
    if (typeof asset.size === 'number' && asset.size > MAX_ATTACHMENT_BYTES) {
      return { ok: false, reason: `${name} is ${sizeLabel(asset.size)}. The limit is ${sizeLabel(MAX_ATTACHMENT_BYTES)} per file.` };
    }
    const base64 = await copy.base64();
    return admit({ name, mime: asset.mimeType ?? '', base64 }, alreadyAttached);
  } catch {
    return { ok: false, reason: 'That file could not be read.' };
  } finally {
    try {
      if (copy?.exists) copy.delete();
    } catch {
      // The cache is cleared by the system eventually.
    }
  }
}
