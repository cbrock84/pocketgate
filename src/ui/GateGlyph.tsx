import Svg, { ClipPath, Defs, G, Line, Path, Polygon, Rect } from 'react-native-svg';
import { View } from 'react-native';

import { useTheme } from './theme';

const OPENING = 'M342 860V480a170 170 0 0 1 340 0V860z';
const JOINTS: [number, number, number, number][] = [
  [625.1, 366.9, 738.3, 253.7],
  [542.5, 322.9, 573.1, 165.9],
  [481.5, 322.9, 450.9, 165.9],
  [398.9, 366.9, 285.7, 253.7],
  [202, 480, 342, 480],
  [682, 480, 822, 480],
  [202, 670, 342, 670],
  [682, 670, 822, 670],
];

/**
 * The Portcullis (D18): a stone arch with an amber gate. This is the
 * clean-edged cut from `assets/brand/mark-clean-on-*.svg`, drawn in code so it
 * follows the theme. `joint` is the color of the mortar lines and should match
 * the surface the mark sits on.
 */
export function GateGlyph({ size = 44, joint }: { size?: number; joint?: string }) {
  const t = useTheme();
  const dark = t.scheme === 'dark';
  const stone = dark ? '#F3F0FF' : '#17132E';
  const bars = dark ? '#FFB547' : '#B86E00';
  const mortar = joint ?? t.bg;
  return (
    <View accessible={false} style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="147 150 730 730" fill="none">
        <Defs>
          <ClipPath id="gate-opening">
            <Path d={OPENING} />
          </ClipPath>
        </Defs>
        <Path d={`M212 860V480a300 300 0 0 1 600 0V860z${OPENING}`} fill={stone} fillRule="evenodd" />
        <G stroke={mortar} strokeWidth={22}>
          {JOINTS.map(([x1, y1, x2, y2]) => (
            <Line key={`${x1}-${y1}`} x1={x1} y1={y1} x2={x2} y2={y2} />
          ))}
        </G>
        <Polygon points="448.3,152.1 575.7,152.1 534.5,337.8 489.5,337.8" fill={stone} stroke={mortar} strokeWidth={22} />
        <G fill={bars} clipPath="url(#gate-opening)">
          <Path d="M405 310H449V790L427 847.2L405 790z" />
          <Path d="M490 310H534V790L512 847.2L490 790z" />
          <Path d="M575 310H619V790L597 847.2L575 790z" />
          <Rect x={342} y={560} width={340} height={37.4} />
          <Rect x={342} y={690} width={340} height={37.4} />
        </G>
      </Svg>
    </View>
  );
}
