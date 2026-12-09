import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform, Share } from 'react-native';

import { exportFileName } from '../core/chatExport';

/**
 * Write an export to the app's cache and open the share sheet on the file
 * (1.2). Nothing is uploaded; the person picks where it goes. The cache copy
 * is replaced by the next export of the same name and cleared by the system.
 */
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
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(contents);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, {
      mimeType: ext === 'md' ? 'text/markdown' : 'application/json',
      UTI: ext === 'md' ? 'net.daringfireball.markdown' : 'public.json',
      dialogTitle: name,
    });
  } else {
    await Share.share({ url: file.uri, title: name });
  }
}
