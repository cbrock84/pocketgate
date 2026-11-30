import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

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

  useEffect(() => {
    if (mode === 'twoPane') router.dismissTo({ pathname: '/sessions', params: { open: id, title: title ?? '' } });
  }, [mode, id, title]);

  return (
    <>
      <Stack.Screen options={{ title: title || 'Chat' }} />
      <ChatPane id={id} title={title ?? ''} />
    </>
  );
}
