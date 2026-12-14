import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { useChats, useGatewayScope } from '../../platform/GatewayProvider';
import { ChatPane } from '../../ui/ChatPane';
import { useLayout } from '../../ui/useLayout';

/**
 * A chat, full screen. On a window wide enough for two panes (an iPad, an
 * unfolded iPhone Duo, a tablet, or a phone rotated into a large window) the
 * chat belongs beside the Chats list instead, so this screen hands over to it.
 * The run, its stream and the draft live in the ChatStore and carry across.
 */
export default function Chat() {
  const { id, title } = useLocalSearchParams<{ id: string; title?: string }>();
  const { mode } = useLayout();
  const scope = useGatewayScope();
  // The server names a chat after its first exchange; show that as soon as it arrives.
  const shown = useChats().get(id).title || title || 'Chat';

  useEffect(() => {
    // The gateway in use goes with the chat id, so the Chats list never opens it on another gateway (D102).
    if (mode === 'twoPane') router.dismissTo({ pathname: '/sessions', params: { open: id, title: title ?? '', scope: scope ?? '' } });
  }, [mode, id, title, scope]);

  return (
    <>
      <Stack.Screen options={{ title: shown }} />
      <ChatPane
        id={id}
        title={shown}
        onOpenChat={(other, otherTitle) => router.replace({ pathname: '/chat/[id]', params: { id: other, title: otherTitle ?? '' } })}
      />
    </>
  );
}
