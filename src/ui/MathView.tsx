import { memo, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { SvgXml } from 'react-native-svg';

import { mathRenderer } from './lazyRenderers';
import { useReadingMetrics, useTheme } from './theme';

/**
 * A display formula drawn natively in the text color (1.2). Wide formulas
 * scroll sideways rather than shrink past reading size. Returns null when the
 * formula has an error, so the caller can show it as code instead.
 */
export const MathView = memo(function MathView({ tex, fallback }: { tex: string; fallback: React.ReactNode }) {
  const pic = useMemo(() => mathRenderer().mathPicture(tex), [tex]);
  const [room, setRoom] = useState(0);
  const t = useTheme();
  const m = useReadingMetrics();
  if (!pic) return <>{fallback}</>;
  // One ex is about half the body size in MathJax's font.
  const ex = m.body * 0.45;
  // Shrink a wide formula to fit, but not below 75%; past that it scrolls.
  const fit = room > 0 ? Math.min(1, Math.max(0.75, room / (pic.widthEx * ex))) : 1;
  const width = Math.ceil(pic.widthEx * ex * fit);
  const height = Math.ceil(pic.heightEx * ex * fit);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={`Formula: ${tex.length > 120 ? `${tex.slice(0, 117)}…` : tex}`} style={styles.box} onLayout={(e) => setRoom(e.nativeEvent.layout.width)}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.center}>
        <SvgXml xml={pic.svg} width={width} height={height} color={t.text} />
      </ScrollView>
    </View>
  );
});

const styles = StyleSheet.create({
  box: { paddingVertical: 4 },
  center: { flexGrow: 1, justifyContent: 'center' },
});
