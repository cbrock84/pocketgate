import { useVideoPlayer, VideoView } from 'expo-video';
import { StyleSheet, View } from 'react-native';

import { isLocalFileUri } from '../core/localMedia';

/**
 * A video or audio file the app has written to its media preview folder,
 * played by the system's player with its own controls (1.2.x). It plays that
 * one local file and nothing else: no address that would fetch, no AirPlay or
 * casting, no picture in picture, no lock-screen controls, no play in the
 * background, and it starts paused, so nothing sounds until the person taps play.
 */
export function MediaPlayer({ uri, title, audio = false }: { uri: string; title: string; audio?: boolean }) {
  // Only a file the app wrote; anything else is never handed to the player.
  const local = isLocalFileUri(uri);
  const player = useVideoPlayer(local ? { uri } : null, (p) => {
    p.loop = false;
    p.allowsExternalPlayback = false;
    p.showNowPlayingNotification = false;
    p.staysActiveInBackground = false;
    p.pause();
  });
  if (!local) return null;
  return (
    <View style={[styles.frame, audio && styles.audio]}>
      <VideoView
        style={styles.flex}
        player={player}
        accessibilityLabel={title}
        nativeControls
        contentFit="contain"
        allowsPictureInPicture={false}
        startsPictureInPictureAutomatically={false}
        allowsVideoFrameAnalysis={false}
        fullscreenOptions={{ enable: !audio }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, backgroundColor: '#000' },
  audio: { flex: 0, height: 120, borderRadius: 12, overflow: 'hidden' },
  flex: { flex: 1 },
});
