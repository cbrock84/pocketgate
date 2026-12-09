import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { exportFileName } from '../core/chatExport';

/**
 * Write an export to the app's cache and open the share sheet on the file
 * (1.2). Nothing is uploaded; the person picks where it goes. Exports live in
 * their own cache folder, emptied at launch and before the next export (not
 * right after sharing: an Android receiver may still be reading the file).
 */

function exportsDir(): Directory {
  return new Directory(Paths.cache, 'exports');
}

/** Remove earlier exports. Called at launch and before each export. */
export function purgeExports(): void {
  if (Platform.OS === 'web') return;
  try {
    const dir = exportsDir();
    if (dir.exists) dir.delete();
  } catch {
    // Nothing to clear, or the system already did.
  }
}
export async function shareExport(title: string, ext: 'md' | 'json', contents: string): Promise<void> {
  const name = exportFileName(title, new Date(), ext);
  if (Platform.OS === 'web') {
    // The browser has no share sheet for files: download it.
    const type = ext === 'md' ? 'text/markdown' : 'application/json';
    const url = URL.createObjectURL(new Blob([contents], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
    return;
  }
  purgeExports();
  const dir = exportsDir();
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, name);
  file.create();
  file.writeSync(contents);
  if (!(await Sharing.isAvailableAsync())) throw new Error('This device has no share sheet for files.');
  await Sharing.shareAsync(file.uri, {
    mimeType: ext === 'md' ? 'text/markdown' : 'application/json',
    UTI: ext === 'md' ? 'net.daringfireball.markdown' : 'public.json',
    dialogTitle: name,
  });
}
