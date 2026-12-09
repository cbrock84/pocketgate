import { Alert, Platform, Share } from 'react-native';

import { EXPORT_RECORD_WARNING, EXPORT_TEXT_NOTE } from '../core/chatExport';
import type { Gateway } from '../core/gateway';
import type { ChatItem } from '../core/transcript';
import { transcriptMarkdown } from '../core/transcriptText';
import { shareExport } from '../platform/exportChat';

/** Ask before something leaves the phone; the web build has no native alert. */
function confirmThen(title: string, message: string, run: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(message)) run();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Export', onPress: run },
  ]);
}

export function shareChat(name: string, items: readonly ChatItem[]): void {
  void Share.share({ message: transcriptMarkdown(name, items) }).catch(() => undefined);
}

export function exportChatText(name: string, items: readonly ChatItem[]): void {
  confirmThen('Export this chat?', EXPORT_TEXT_NOTE, () =>
    void shareExport(name, 'md', transcriptMarkdown(name, items)).catch((e: Error) => Alert.alert('Couldn’t export the chat', e.message)),
  );
}

export function exportChatRecord(gateway: Gateway, sessionId: string, name: string): void {
  if (!gateway.exportSession) return;
  confirmThen('Export the full record?', EXPORT_RECORD_WARNING, () =>
    void gateway.exportSession!(sessionId)
      .then((json) => shareExport(name, 'json', json))
      .catch((e: Error) => Alert.alert('Couldn’t export the full record', e.message)),
  );
}
