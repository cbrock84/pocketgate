import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

/**
 * Dictation into the message box, on the phone only (D23).
 *
 * Speech is recognized by the device's own model. If the device cannot do
 * that, there is no mic button: the alternative is sending audio to Apple or
 * Google, and this app talks to the person's gateway and nothing else.
 */
export function dictationAvailable(): boolean {
  if (Platform.OS === 'web') return false;
  // D65: before Android 13 the library falls back to the default recognizer with only a *preference*
  // for offline, which may send audio to Google. Require 13+ so on-device is guaranteed.
  if (Platform.OS === 'android' && Number(Platform.Version) < 33) return false;
  try {
    return ExpoSpeechRecognitionModule.isRecognitionAvailable() && ExpoSpeechRecognitionModule.supportsOnDeviceRecognition();
  } catch {
    return false;
  }
}

const QUIET_ERRORS = new Set(['aborted', 'no-speech']);

function messageFor(code: string): string {
  if (code === 'not-allowed') return 'Dictation needs microphone and speech recognition access. Turn them on in Settings.';
  if (code === 'language-not-supported') return 'This device has no on-device dictation for your language.';
  return 'Dictation stopped. Try again.';
}

interface Dictation {
  listening: boolean;
  error: string | null;
  /** Start listening; `onText` receives the whole transcript so far, each time it changes. */
  start(onText: (text: string) => void): Promise<void>;
  stop(): void;
  /** Stop at once and drop anything not yet delivered: the chat it was writing into is gone. */
  cancel(): void;
}

export function useDictation(): Dictation {
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sink = useRef<((text: string) => void) | null>(null);

  // Mirrors `listening` for the unmount cleanup, which cannot read state.
  const live = useRef(false);

  useSpeechRecognitionEvent('start', () => {
    live.current = true;
    setListening(true);
  });
  useSpeechRecognitionEvent('end', () => {
    live.current = false;
    setListening(false);
    sink.current = null;
  });
  useSpeechRecognitionEvent('result', (event) => {
    const text = event.results[0]?.transcript;
    if (text !== undefined) sink.current?.(text);
  });
  useSpeechRecognitionEvent('error', (event) => {
    live.current = false;
    setListening(false);
    if (!QUIET_ERRORS.has(event.error)) setError(messageFor(event.error));
  });

  const start = useCallback(async (onText: (text: string) => void) => {
    setError(null);
    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) {
        setError(messageFor('not-allowed'));
        return;
      }
      sink.current = onText;
      // Set before the native 'start' event, so leaving the chat in that gap still closes the microphone.
      live.current = true;
      ExpoSpeechRecognitionModule.start({
        interimResults: true,
        continuous: true,
        addsPunctuation: true,
        // Never fall back to a network recognizer.
        requiresOnDeviceRecognition: true,
      });
    } catch {
      live.current = false;
      setError(messageFor('unknown'));
    }
  }, []);

  const stop = useCallback(() => {
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      setListening(false);
    }
  }, []);

  const cancel = useCallback(() => {
    // Nothing more reaches the old chat's message box, even if the recognizer has a last result queued.
    sink.current = null;
    if (!live.current) return;
    live.current = false;
    setListening(false);
    try {
      ExpoSpeechRecognitionModule.abort();
    } catch {
      // The recognizer was already gone.
    }
  }, []);

  // The microphone is only for the message box on screen: leaving the chat closes it.
  useEffect(() => cancel, [cancel]);

  return { listening, error, start, stop, cancel };
}
