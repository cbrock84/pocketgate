import { useCallback, useRef, useState, type ComponentRef, type ReactElement } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { MAX_NAME_LENGTH, renameValue } from '../core/uiRules';
import { Button } from './Button';
import { font, radius, themed, useTheme } from './theme';

export type TextPromptOptions = {
  title: string;
  message?: string;
  /** The current value; shown selected so typing replaces it. */
  value: string;
  saveLabel?: string;
  /** Called with the cleaned new value, only when it differs from `value` (see `renameValue`). */
  onSave(value: string): void;
};

/**
 * A one-field text prompt on every platform (D57). iOS keeps the system's
 * `Alert.prompt`; Android and the web, which have no such alert, get a small
 * dialog drawn here. Render the returned element once anywhere in the screen.
 */
export function useTextPrompt(): [ReactElement | null, (options: TextPromptOptions) => void] {
  const [open, setOpen] = useState<TextPromptOptions | null>(null);

  const ask = useCallback((options: TextPromptOptions) => {
    if (Platform.OS === 'ios') {
      Alert.prompt(
        options.title,
        options.message,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: options.saveLabel ?? 'Save',
            onPress: (text?: string) => {
              const next = renameValue(text, options.value);
              if (next) options.onSave(next);
            },
          },
        ],
        'plain-text',
        options.value,
      );
      return;
    }
    setOpen(options);
  }, []);

  const element = open ? <TextPromptDialog key={open.title + open.value} options={open} onClose={() => setOpen(null)} /> : null;
  return [element, ask];
}

function TextPromptDialog({ options, onClose }: { options: TextPromptOptions; onClose(): void }) {
  const styles = useStyles();
  const t = useTheme();
  const [text, setText] = useState(options.value);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const next = renameValue(text, options.value);

  const save = () => {
    if (!next) return;
    onClose();
    options.onSave(next);
  };

  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} statusBarTranslucent onShow={() => input.current?.focus()}>
      <KeyboardAvoidingView behavior={Platform.OS === 'android' ? 'height' : 'padding'} style={styles.flex}>
        <Pressable accessibilityLabel="Cancel" accessibilityRole="button" style={[StyleSheet.absoluteFill, { backgroundColor: t.scrim }]} onPress={onClose} />
        <View style={styles.center} pointerEvents="box-none">
          <View style={styles.card} accessibilityViewIsModal>
            <Text accessibilityRole="header" style={styles.title}>
              {options.title}
            </Text>
            {options.message ? <Text style={styles.message}>{options.message}</Text> : null}
            <TextInput
              ref={input}
              value={text}
              onChangeText={setText}
              selectTextOnFocus
              autoFocus={Platform.OS === 'web'}
              maxLength={MAX_NAME_LENGTH}
              returnKeyType="done"
              onSubmitEditing={save}
              accessibilityLabel={options.title}
              placeholder="Name"
              placeholderTextColor={t.muted}
              selectionColor={t.accent}
              style={styles.input}
            />
            <View style={styles.buttons}>
              <Button label="Cancel" variant="secondary" compact onPress={onClose} style={styles.button} />
              <Button label={options.saveLabel ?? 'Save'} compact disabled={!next} onPress={save} style={styles.button} />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1 },
    center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
    card: {
      width: '100%',
      maxWidth: 400,
      backgroundColor: t.surface,
      borderRadius: radius.card,
      padding: 20,
      gap: 12,
    },
    title: { color: t.text, fontFamily: font.bold, fontSize: 18, lineHeight: 24 },
    message: { color: t.muted, fontFamily: font.regular, fontSize: 15, lineHeight: 21 },
    input: {
      minHeight: 48,
      borderRadius: radius.input,
      borderWidth: 1,
      borderColor: t.controlBorder,
      backgroundColor: t.fieldBg,
      color: t.text,
      fontFamily: font.medium,
      fontSize: 16,
      paddingHorizontal: 14,
    },
    buttons: { flexDirection: 'row', gap: 10, justifyContent: 'flex-end', marginTop: 4 },
    button: { flex: 1 },
  }),
);
