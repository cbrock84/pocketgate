import { JetBrainsMono_400Regular, JetBrainsMono_600SemiBold } from '@expo-google-fonts/jetbrains-mono';
import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from '@expo-google-fonts/manrope';
import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';

import { loadAppearance } from '../platform/appearance';
import { loadHostFilter } from '../platform/hostFilter';
import { loadListHidden } from '../platform/listHidden';
import { loadPrivacy } from '../platform/privacy';
import { loadReading } from '../platform/readingComfort';
import { useWhatsNew } from '../platform/whatsNew';
import { purgeExports } from '../platform/exportChat';
import { purgePreviews } from '../platform/previewCopies';
import { useQuickActions } from '../platform/quickActions';
import { purgeShareCopies, useShareInbox } from '../platform/shareInbox';
import { GatewayProvider, useGatewayContext } from '../platform/GatewayProvider';
import { useReviewPrompt } from '../platform/reviewPrompt';
import { LockCover } from '../ui/LockCover';
import { themed, useTheme, font } from '../ui/theme';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const [loaded, failed] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
    JetBrainsMono_400Regular,
    JetBrainsMono_600SemiBold,
  });
  // The saved light or dark choice is applied before the first screen, so it never flashes the other one.
  const [appearanceReady, setAppearanceReady] = useState(false);
  useEffect(() => {
    purgeExports();
    purgePreviews();
    purgeShareCopies();
    void Promise.all([loadAppearance(), loadReading(), loadListHidden(), loadHostFilter(), loadPrivacy()]).finally(() => setAppearanceReady(true));
  }, []);
  // Fonts are bundled, so this is a frame or two; a failure falls back to system fonts.
  if ((!loaded && failed === null) || !appearanceReady) return null;

  return (
    <GatewayProvider>
      <RootStack />
    </GatewayProvider>
  );
}

function RootStack() {
  const t = useTheme();
  const { state } = useGatewayContext();
  const loading = state.status === 'loading';
  useReviewPrompt();
  useWhatsNew();
  useQuickActions(!loading);
  useShareInbox(!loading, state.status === 'ready');

  // Keep the splash up until the saved profile is read, so a cold-start deep
  // link never renders a gateway screen before there is a gateway.
  useEffect(() => {
    if (!loading) void SplashScreen.hideAsync().catch(() => undefined);
  }, [loading]);

  if (loading) return null;

  return (
    <>
      <StatusBar style={t.scheme === 'light' ? 'dark' : 'light'} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.bg },
          headerTintColor: t.text,
          headerTitleStyle: { fontFamily: font.bold, fontSize: 17 },
          headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: t.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="connect" options={{ title: '' }} />
        <Stack.Screen name="alert" options={{ headerShown: false, animation: 'none' }} />
        <Stack.Screen name="quick" options={{ headerShown: false, animation: 'none' }} />
        <Stack.Screen name="share" options={{ title: 'Add to a chat', presentation: 'modal' }} />
        {/* Signed out, these redirect to the welcome screen instead of throwing. */}
        <Stack.Protected guard={state.status === 'ready'}>
          <Stack.Screen name="sessions" options={{ title: '', headerBackVisible: false }} />
          <Stack.Screen name="chat/[id]" options={{ title: 'Chat' }} />
          <Stack.Screen name="settings" options={{ title: 'Settings' }} />
          <Stack.Screen name="alerts" options={{ title: 'Alerts' }} />
          <Stack.Screen name="agents" options={{ title: 'Agents' }} />
          <Stack.Screen name="gateway-access" options={{ title: 'Proxy sign-in' }} />
          <Stack.Screen name="start-instruction" options={{ title: 'Starting instruction' }} />
          <Stack.Screen
            name="model"
            options={{ presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, sheetCornerRadius: 28 }}
          />
          <Stack.Screen
            name="chat-options"
            options={{ presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, sheetCornerRadius: 28 }}
          />
          <Stack.Screen
            name="edit-message"
            options={{ presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, sheetCornerRadius: 28 }}
          />
          <Stack.Screen
            name="files"
            options={{ presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, sheetCornerRadius: 28 }}
          />
          <Stack.Screen
            name="change-folder"
            options={{ presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, sheetCornerRadius: 28 }}
          />
          <Stack.Screen name="file" options={{ presentation: 'modal', headerShown: false }} />
          <Stack.Screen
            name="image"
            options={{ presentation: 'transparentModal', animation: 'fade', headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}
          />
          <Stack.Screen
            name="whats-new"
            options={{ presentation: 'formSheet', headerShown: false, sheetAllowedDetents: [0.6, 1], sheetGrabberVisible: true, sheetCornerRadius: 28 }}
          />
          <Stack.Screen name="server/index" options={{ title: 'Status & stats' }} />
          <Stack.Screen name="server/usage" options={{ title: 'Usage' }} />
          <Stack.Screen name="server/activity" options={{ title: 'Scheduled jobs' }} />
          <Stack.Screen name="server/providers" options={{ title: 'Providers' }} />
          <Stack.Screen name="server/models" options={{ title: 'Models' }} />
          <Stack.Screen name="server/skills" options={{ title: 'Skills' }} />
          <Stack.Screen name="server/connectors" options={{ title: 'Connectors' }} />
          <Stack.Screen name="server/logs" options={{ title: 'Logs' }} />
          <Stack.Screen name="server/job" options={{ title: 'Scheduled job' }} />
          <Stack.Screen name="server/job-edit" options={{ title: 'Edit job' }} />
          <Stack.Screen name="server/tasks" options={{ title: 'Tasks' }} />
          <Stack.Screen name="server/task" options={{ title: 'Task' }} />
          <Stack.Screen name="server/task-edit" options={{ title: 'Edit task' }} />
        </Stack.Protected>
      </Stack>
      <LockCover />
    </>
  );
}
