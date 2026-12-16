/**
 * Shared pieces of the Server tab screens (D43): polling, cards, the
 * "Needs you" strip and the demo label.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DEMO_HOST_NAME, gatewayNameForApproval, NEUTRAL_HOST_NAME } from '../core/approvalHost';
import { readableInset } from '../core/layout';
import type { ServerSource } from '../core/serverStats';
import { latestOnly, pollFailed, type Polled } from '../core/uiRules';
import { useGatewayContext } from '../platform/GatewayProvider';
import { themed, useTheme, font, radius } from './theme';
import { useLayout } from './useLayout';

export type Loaded<T> = Polled<T>;

/**
 * Calls `load` now and every `everyMs` while the app is in the foreground.
 * A failed poll keeps the last good value, marked stale (D54), so a blip does
 * not blank the screen. New deps (another usage window) start from loading, so
 * old figures never sit under the new label. With `active` false (a screen
 * that isn't focused) nothing is read; it reads at once when it turns true.
 */
export function usePoll<T>(load: () => Promise<T>, everyMs: number | null, deps: readonly unknown[], active = true): [Loaded<T>, () => Promise<void>] {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  // Only the newest request writes: a slow answer for the last window never lands under the new one's label.
  const guard = useRef(latestOnly()).current;
  const run = useCallback(async () => {
    const current = guard.begin();
    try {
      const value = await load();
      if (current()) setState({ status: 'ok', value });
    } catch (e) {
      if (current()) setState((s) => pollFailed(s, e instanceof Error ? e.message : String(e)));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const shown = useRef(run);
  useEffect(() => {
    if (shown.current !== run) {
      shown.current = run;
      setState({ status: 'loading' });
    }
    if (!active) return () => guard.cancel();
    void run();
    if (everyMs === null) return () => guard.cancel();
    let timer: ReturnType<typeof setInterval> | null = setInterval(() => void run(), everyMs);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active' && !timer) {
        void run();
        timer = setInterval(() => void run(), everyMs);
      } else if (s !== 'active' && timer) {
        clearInterval(timer);
        timer = null;
      }
    });
    return () => {
      guard.cancel();
      if (timer) clearInterval(timer);
      sub.remove();
    };
  }, [run, everyMs, guard, active]);

  return [state, run];
}

/**
 * The active gateway's Server source, or null in Basic mode, with the gateway's saved
 * name as confirms show it (never its address, D111).
 */
export function useServerSource(): { server: ServerSource | null; demo: boolean; gatewayName: string } {
  const { state } = useGatewayContext();
  if (state.status !== 'ready') return { server: null, demo: false, gatewayName: NEUTRAL_HOST_NAME };
  const gatewayName = state.open.target === 'demo' ? DEMO_HOST_NAME : gatewayNameForApproval(state.open.target).text;
  return { server: state.gateway.server ?? null, demo: state.profile.mode === 'demo', gatewayName };
}

/** Scrolling page with pull-to-refresh, centered at a readable width. */
export function ServerPage({ children, onRefresh }: { children: ReactNode; onRefresh?: () => Promise<void> }) {
  const styles = useStyles();
  const t = useTheme();
  const { width } = useLayout();
  const [refreshing, setRefreshing] = useState(false);
  const side = readableInset(width, 16);
  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={[styles.page, { paddingHorizontal: side }]}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            tintColor={t.muted}
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void onRefresh().finally(() => setRefreshing(false));
            }}
          />
        ) : undefined
      }
    >
      {children}
    </ScrollView>
  );
}

/** Content width inside a ServerPage card, for sizing charts. */
export function useCardWidth(): number {
  const { width } = useLayout();
  return width - 2 * readableInset(width, 16) - 2 * 18;
}

export function Card({ title, children, onPress, action }: { title?: string; children: ReactNode; onPress?: () => void; action?: string }) {
  const styles = useStyles();
  const t = useTheme();
  const body = (
    <>
      {title ? (
        <View style={styles.cardHead}>
          <Text accessibilityRole="header" style={styles.cardTitle}>
            {title}
          </Text>
          {action ? <Text style={[styles.small, { color: t.link }]}>{action} ›</Text> : null}
        </View>
      ) : null}
      {children}
    </>
  );
  return onPress ? (
    <Pressable accessibilityRole="button" accessibilityHint={action} onPress={onPress} style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}>
      {body}
    </Pressable>
  ) : (
    <View style={styles.card}>{body}</View>
  );
}

/** The one thing that needs the person. Amber is reserved for this (D5). */
export function NeedsYou({ text }: { text: string }) {
  const styles = useStyles();
  return (
    <View accessibilityRole="alert" style={styles.needs}>
      <Text style={styles.needsLabel}>Needs you</Text>
      <Text style={styles.needsText}>{text}</Text>
    </View>
  );
}

/** Shown while a screen's first answer is on its way, so it is never a blank page. */
export function Loading({ label = 'Loading' }: { label?: string }) {
  const t = useTheme();
  return <ActivityIndicator accessibilityLabel={label} style={{ marginTop: 24 }} color={t.accent} />;
}

export function DemoNote() {
  const styles = useStyles();
  return <Text style={styles.small}>Demo data. Connect your own gateway in Settings to see its stats.</Text>;
}

/** One plain line where a gateway's Hermes does not offer a part (1.4): an older Hermes hides it, nothing more. */
export function NotServed({ what }: { what: string }) {
  const styles = useStyles();
  return <Text style={[styles.small, { paddingHorizontal: 4 }]}>This gateway’s Hermes doesn’t report {what}.</Text>;
}

/** What a Gateway section screen says in Basic mode. */
export function BasicModeNotice({ what }: { what: string }) {
  return <Notice title="Not available in Basic mode" body={`${what} come from the Hermes dashboard. Add this gateway again with its dashboard address to see them.`} />;
}

export function Notice({ title, body }: { title: string; body: string }) {
  const styles = useStyles();
  return (
    <View style={styles.notice}>
      <Text style={styles.noticeTitle}>{title}</Text>
      <Text style={styles.small}>{body}</Text>
    </View>
  );
}

/** Two-column label/value row. Values are monospaced. */
export function Stat({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text selectable style={styles.statValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

export function Segmented<T extends string | number>({ options, value, onChange }: { options: ReadonlyArray<{ value: T; label: string }>; value: T; onChange: (v: T) => void }) {
  const styles = useStyles();
  return (
    <View accessibilityRole="tablist" style={styles.seg}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            // The pill is 36 points tall; the slop makes the target 44.
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => onChange(o.value)}
            style={[styles.segItem, on && styles.segOn]}
          >
            <Text style={[styles.segText, on && styles.segTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export const useServerStyles = themed((t) =>
  StyleSheet.create({
    flex: { flex: 1, backgroundColor: t.bg },
    page: { paddingVertical: 16, gap: 14 },
    card: { backgroundColor: t.surface, borderRadius: radius.card, borderWidth: 1, borderColor: t.surfaceBorder, padding: 18, gap: 12 },
    cardHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    cardTitle: { fontFamily: font.bold, fontSize: 13, color: t.muted, textTransform: 'uppercase', letterSpacing: 1 },
    small: { fontSize: 13, lineHeight: 19, color: t.muted },
    needs: { backgroundColor: t.amberBg, borderColor: t.amberBorder, borderWidth: 1, borderRadius: radius.card, padding: 16, gap: 4 },
    needsLabel: { fontFamily: font.bold, fontSize: 13, color: t.amberText, textTransform: 'uppercase', letterSpacing: 1 },
    needsText: { fontFamily: font.semibold, fontSize: 16, color: t.text },
    notice: { backgroundColor: t.surface, borderRadius: radius.card, padding: 20, gap: 6 },
    noticeTitle: { fontFamily: font.bold, fontSize: 17, color: t.text },
    stat: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, minHeight: 28 },
    statLabel: { fontSize: 15, color: t.muted },
    statValue: { fontFamily: font.mono, fontSize: 15, color: t.text, flexShrink: 1 },
    seg: { flexDirection: 'row', backgroundColor: t.raised, borderRadius: 12, padding: 3 },
    segItem: { flex: 1, minHeight: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
    segOn: { backgroundColor: t.surface },
    segText: { fontFamily: font.semibold, fontSize: 14, color: t.muted },
    segTextOn: { color: t.text },
  }),
);
const useStyles = useServerStyles;

/** Read-only settings, label over value so long values wrap (a job's Advanced section). */
export function SettingsList({ rows }: { rows: ReadonlyArray<{ key: string; label: string; value: string }> }) {
  const styles = useStyles();
  return (
    <View style={{ gap: 10 }}>
      {rows.map((r) => (
        <View key={r.key} accessible accessibilityLabel={`${r.label}: ${r.value}`} style={{ gap: 2 }}>
          <Text style={styles.statLabel}>{r.label}</Text>
          <Text selectable style={[styles.statValue, { flexShrink: 0 }]}>
            {r.value}
          </Text>
        </View>
      ))}
    </View>
  );
}
