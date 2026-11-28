import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { GatewayProvider } from '../platform/GatewayProvider';
import { useTheme } from '../ui/theme';

export default function RootLayout() {
  const t = useTheme();
  return (
    <GatewayProvider>
      <StatusBar style="auto" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.bg },
          headerTintColor: t.text,
          contentStyle: { backgroundColor: t.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="connect" options={{ title: 'Connect a gateway' }} />
        <Stack.Screen name="sessions" options={{ title: 'Chats', headerBackVisible: false }} />
        <Stack.Screen name="chat/[id]" options={{ title: 'Chat' }} />
        <Stack.Screen name="settings" options={{ title: 'Settings' }} />
      </Stack>
    </GatewayProvider>
  );
}
