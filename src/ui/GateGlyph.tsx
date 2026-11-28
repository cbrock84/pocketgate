import { StyleSheet, View } from 'react-native';

import { theme } from './theme';

/** Two posts and a crossbar on an amber tile: the "gate" an approval holds shut. */
export function GateGlyph({ size = 44 }: { size?: number }) {
  const post = size * 0.11;
  const inset = size * 0.24;
  return (
    <View
      accessible={false}
      style={[styles.tile, { width: size, height: size, borderRadius: size * 0.3, backgroundColor: theme.amber }]}
    >
      <View style={[styles.post, { left: inset, width: post, top: size * 0.22, bottom: size * 0.22, borderRadius: post }]} />
      <View style={[styles.post, { right: inset, width: post, top: size * 0.22, bottom: size * 0.22, borderRadius: post }]} />
      <View style={[styles.post, { left: inset, right: inset, height: post, top: size * 0.36, borderRadius: post }]} />
      <View style={[styles.post, { left: inset, right: inset, height: post, top: size * 0.56, borderRadius: post }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { position: 'relative' },
  post: { position: 'absolute', backgroundColor: theme.amberInk },
});
