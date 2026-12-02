import Svg, { Path } from 'react-native-svg';
import { View } from 'react-native';

import { useTheme } from './theme';

/** The gate: an outer amber arch over an inner violet one (Gate spec mockup). */
export function GateGlyph({ size = 44 }: { size?: number }) {
  const t = useTheme();
  return (
    <View accessible={false} style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
        <Path d="M12 56V28a20 20 0 0 1 40 0v28" stroke={t.glyphOuter} strokeWidth={5} strokeLinecap="round" />
        <Path d="M24 56V31a8 8 0 0 1 16 0v25" stroke={t.glyphInner} strokeWidth={5} strokeLinecap="round" />
      </Svg>
    </View>
  );
}
