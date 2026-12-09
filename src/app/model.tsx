import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ModelChoice, ModelList } from '../core/gateway';
import { modelKey, modelNotice, modelSections } from '../core/modelPicker';
import { toggleFavorite, useModelFavorites } from '../platform/modelFavorites';
import { EffortDial } from '../ui/EffortDial';
import { forgetCachedModels } from '../ui/modelCache';
import { useGateway } from '../platform/GatewayProvider';
import { Button } from '../ui/Button';
import { haptic } from '../ui/haptics';
import { themed, useTheme, font, mono, radius } from '../ui/theme';

/**
 * Pick the model for one chat (D20), redesigned in 1.2 with search, favorites
 * and how hard it thinks. A native sheet, so drag, detents and dismissal are
 * the system's. Switching here never touches the server's default model: that
 * is an admin change, and the phone makes none.
 */
export default function Model() {
  const styles = useStyles();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const gateway = useGateway();
  const [list, setList] = useState<ModelList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const favorites = useModelFavorites();

  useEffect(() => {
    let live = true;
    setError(null);
    gateway.listModels!(id).then(
      (got) => live && setList(got),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [gateway, id, attempt]);

  const keyOf = modelKey;

  async function choose(choice: ModelChoice, confirmed = false) {
    if (choice.current || switching) return;
    setSwitching(keyOf(choice));
    setError(null);
    try {
      const result = await gateway.setModel!(id, choice, confirmed);
      if (result.needsConfirm) {
        setSwitching(null);
        Alert.alert('This model costs more', result.needsConfirm, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Switch anyway', onPress: () => void choose(choice, true) },
        ]);
        return;
      }
      haptic.success();
      forgetCachedModels(gateway);
      if (result.warning) Alert.alert('Switched', result.warning, [{ text: 'OK', onPress: () => router.back() }]);
      else router.back();
    } catch (e) {
      haptic.error();
      setError((e as Error).message);
      setSwitching(null);
    }
  }

  const sections = list ? modelSections(list.choices, query, favorites) : [];
  const notice = list ? modelNotice(list) : null;

  return (
    // nestedScrollEnabled lets Android's bottom sheet hand a drag to the list once the sheet is fully open (D58).
    <ScrollView nestedScrollEnabled style={styles.flex} contentContainerStyle={[styles.screen, { paddingBottom: insets.bottom + 24 }]}>
      {/* iOS draws the sheet's grabber itself (sheetGrabberVisible); Android's sheet has none, so draw the Material drag handle. */}
      {Platform.OS === 'android' ? <View importantForAccessibility="no" style={styles.handle} /> : null}
      <Text accessibilityRole="header" style={styles.title}>
        Model for this chat
      </Text>
      <Text style={styles.body}>Applies to this chat only. Your gateway's default stays as it is.</Text>
      {notice ? (
        <View accessibilityRole="alert" style={styles.notice}>
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      ) : null}
      <EffortDial gateway={gateway} sessionId={id} />
      {list && list.choices.length > 6 ? (
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search models"
          placeholderTextColor={t.muted}
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          accessibilityLabel="Search models"
          style={styles.search}
        />
      ) : null}
      {error ? (
        <View style={styles.block}>
          <Text style={styles.error}>{error}</Text>
          {list ? null : <Button label="Try again" variant="secondary" compact onPress={() => setAttempt((n) => n + 1)} />}
        </View>
      ) : null}
      {!list && !error ? <ActivityIndicator style={{ marginTop: 24 }} color={t.accent} /> : null}
      {list && list.choices.length === 0 ? <Text style={styles.body}>Your gateway lists no other models it is signed in to.</Text> : null}
      {list && list.choices.length > 0 && sections.length === 0 ? <Text style={styles.body}>No model matches “{query}”.</Text> : null}
      {sections.map(({ title: provider, choices }) => (
        <View key={provider} style={styles.block}>
          <Text style={styles.label}>{provider}</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={provider} style={styles.card}>
            {choices.map((c, i) => {
              const busy = switching === keyOf(c);
              const fav = favorites.has(keyOf(c));
              return (
                <View key={keyOf(c)} style={[styles.rowWrap, i > 0 && styles.rowDivider]}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: c.current, busy, disabled: !!switching }}
                  accessibilityLabel={`${c.model}${c.price ? `, ${c.price}` : ''}${c.current ? ', in use' : ''}`}
                  disabled={!!switching}
                  onPress={() => void choose(c)}
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.6 }]}
                >
                  <View style={styles.rowText}>
                    <Text style={[styles.model, mono]}>{c.model}</Text>
                    {c.price || provider === 'Favorites' ? (
                      <Text style={styles.price}>{[provider === 'Favorites' ? c.providerName : null, c.price].filter(Boolean).join(' · ')}</Text>
                    ) : null}
                  </View>
                  {busy ? <ActivityIndicator color={t.accent} /> : c.current ? <Text style={styles.current}>In use</Text> : null}
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={fav ? `Remove ${c.model} from favorites` : `Add ${c.model} to favorites`}
                  onPress={() => {
                    haptic.tap();
                    toggleFavorite(keyOf(c));
                  }}
                  style={({ pressed }) => [styles.star, pressed && { opacity: 0.6 }]}
                >
                  <Text style={[styles.starText, fav && { color: t.accent }]}>{fav ? '★' : '☆'}</Text>
                </Pressable>
                </View>
              );
            })}
          </View>
        </View>
      ))}
    </ScrollView>
  );
}

const useStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    screen: { padding: 20, paddingTop: 24, gap: 14 },
    handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2, backgroundColor: t.controlBorder, marginTop: -8, marginBottom: 2 },
    title: { fontFamily: font.heavy, fontSize: 22, lineHeight: 27, letterSpacing: -0.4, color: t.text },
    body: { fontSize: 15, lineHeight: 22, color: t.muted },
    block: { gap: 8 },
    label: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
    card: { backgroundColor: t.surface, borderRadius: radius.card, paddingHorizontal: 16 },
    rowWrap: { flexDirection: 'row', alignItems: 'center' },
    row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10 },
    star: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 },
    starText: { fontSize: 20, color: t.muted },
    search: { minHeight: 44, borderRadius: radius.input, borderWidth: 1, borderColor: t.controlBorder, backgroundColor: t.fieldBg, paddingHorizontal: 14, fontSize: 16, color: t.text, fontFamily: font.regular },
    notice: { backgroundColor: t.raised, borderColor: t.border, borderWidth: 1, borderRadius: radius.input, padding: 12 },
    noticeText: { fontSize: 14, lineHeight: 20, color: t.text },
    rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.divider },
    rowText: { flex: 1, gap: 2 },
    model: { fontSize: 15, lineHeight: 21, color: t.text },
    price: { fontSize: 13, color: t.muted },
    current: { fontFamily: font.bold, fontSize: 13, color: t.accent },
    error: { fontSize: 14, lineHeight: 20, color: t.error },
  }),
);
