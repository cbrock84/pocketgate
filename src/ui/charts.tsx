/**
 * Small charts for the Server tab (D43). Violet and its tints only: amber is
 * reserved for "needs you" and never draws data (D5).
 */

import { Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { font, mono, useTheme } from './theme';

/** A ring that fills to `percent`, with the value in the middle. */
export function Gauge({ percent, label, detail, size = 96 }: { percent: number | null; label: string; detail?: string; size?: number }) {
  const t = useTheme();
  const stroke = 9;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = percent === null ? 0 : Math.min(100, Math.max(0, percent));
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${percent === null ? 'unknown' : `${Math.round(p)} percent`}${detail ? `, ${detail}` : ''}`}
      style={{ alignItems: 'center', gap: 6, flex: 1 }}
    >
      <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg width={size} height={size} style={{ position: 'absolute' }}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={t.raised} strokeWidth={stroke} fill="none" />
          <Circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            stroke={t.accent}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${(c * p) / 100} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        </Svg>
        <Text style={{ ...mono, fontSize: size < 80 ? 16 : 20, color: t.text }} maxFontSizeMultiplier={1.3}>
          {percent === null ? '–' : `${Math.round(p)}%`}
        </Text>
      </View>
      <Text style={{ fontFamily: font.semibold, fontSize: 14, color: t.text }}>{label}</Text>
      {detail ? (
        <Text style={{ ...mono, fontSize: 12, color: t.muted }} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </View>
  );
}

/** A line of 0–100 samples, oldest on the left. */
export function Sparkline({ samples, width, height = 44 }: { samples: readonly number[]; width: number; height?: number }) {
  const t = useTheme();
  if (samples.length < 2 || width <= 0) return <View style={{ height }} />;
  const step = width / (samples.length - 1);
  const y = (v: number) => height - 2 - (Math.min(100, Math.max(0, v)) / 100) * (height - 4);
  const line = samples.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const area = `${line} L${width},${height} L0,${height} Z`;
  return (
    <Svg width={width} height={height}>
      <Path d={area} fill={t.accent} fillOpacity={0.14} />
      <Path d={line} stroke={t.accent} strokeWidth={2} fill="none" strokeLinejoin="round" />
    </Svg>
  );
}

export interface BarSeries {
  key: string;
  label: string;
  /** Opacity of the accent, so the series stay one hue. */
  opacity: number;
}

/** Stacked daily bars. `rows[i][key]` is that day's value for a series. */
export function StackedBars({
  rows,
  series,
  width,
  height = 140,
}: {
  rows: ReadonlyArray<Record<string, number>>;
  series: readonly BarSeries[];
  width: number;
  height?: number;
}) {
  const t = useTheme();
  if (rows.length === 0 || width <= 0) return <View style={{ height }} />;
  const totals = rows.map((r) => series.reduce((s, x) => s + (r[x.key] ?? 0), 0));
  const max = Math.max(1, ...totals);
  const slot = width / rows.length;
  const bar = Math.max(2, slot * 0.68);
  return (
    <View style={{ gap: 10 }}>
      <Svg width={width} height={height} accessible accessibilityRole="image" accessibilityLabel={`Bar chart, ${rows.length} ${rows.length === 1 ? 'day' : 'days'}. The totals are listed above.`}>
        {rows.map((r, i) => {
          let top = height;
          return series.map((s) => {
            const h = ((r[s.key] ?? 0) / max) * (height - 2);
            top -= h;
            return h > 0 ? (
              <Rect key={`${i}-${s.key}`} x={i * slot + (slot - bar) / 2} y={top} width={bar} height={h} rx={Math.min(3, bar / 3)} fill={t.accent} fillOpacity={s.opacity} />
            ) : null;
          });
        })}
      </Svg>
      <View style={{ flexDirection: 'row', gap: 16, flexWrap: 'wrap' }}>
        {series.map((s) => (
          <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: t.accent, opacity: s.opacity }} />
            <Text style={{ fontSize: 13, color: t.muted }}>{s.label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

/** A horizontal share bar, for "by model" and "top tools". */
export function ShareRow({ label, value, share }: { label: string; value: string; share: number }) {
  const t = useTheme();
  return (
    <View style={{ gap: 6, paddingVertical: 8 }} accessible accessibilityLabel={`${label}, ${value}`}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
        <Text style={{ ...mono, fontSize: 14, color: t.text, flexShrink: 1 }} numberOfLines={1}>
          {label}
        </Text>
        <Text style={{ ...mono, fontSize: 14, color: t.muted }}>{value}</Text>
      </View>
      <View style={{ height: 6, borderRadius: 3, backgroundColor: t.raised, overflow: 'hidden' }}>
        <View style={{ width: `${Math.max(2, Math.min(100, share * 100))}%`, height: 6, borderRadius: 3, backgroundColor: t.accent }} />
      </View>
    </View>
  );
}
