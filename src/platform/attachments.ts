import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';

import { admit, type Admitted } from '../core/attachmentRules';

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

/** Any file from Files. Read into memory once, so the size cap in `admit` matters. */
export async function pickFile(alreadyAttached: number): Promise<Picked> {
  try {
    const result = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true, base64: true });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return cancelled;
    if (!asset.base64) return { ok: false, reason: `${asset.name} could not be read.` };
    return admit({ name: asset.name, mime: asset.mimeType ?? '', base64: asset.base64 }, alreadyAttached);
  } catch {
    return { ok: false, reason: 'That file could not be read.' };
  }
}
