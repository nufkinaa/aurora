// Trailers, played by ExoPlayer (react-native-video). What plays was chosen beforehand
// (trailers.ts): Apple's HLS trailer, or a YouTube one resolved on this TV.
//
// The picture is a SurfaceView, on the billboard too: it sits BELOW the window, so the views
// drawn after it (dim, scrim, text) are blended over it, and neither rounded clipping nor an
// ancestor's opacity reaches it the same way on every Android.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {StyleSheet, View, ViewStyle, StyleProp} from 'react-native';
import Video, {OnProgressData, OnVideoErrorData, ViewType} from 'react-native-video';
import {refreshTrailer, ResolvedTrailer, trailerPlayFailed} from '../trailers';
import {track} from '../usage';

export type TrailerState = 'ready' | 'playing' | 'paused' | 'ended' | 'error';

// Apple's playlists go up to 4K HEVC; a 4K decode under the UI janks a weak TV, so 1080p is the cap.
const MAX_BITRATE_HERO = 6_000_000;
const MAX_BITRATE_SHEET = 9_000_000;

// 'stop' ends the player's work for good, for an owner that cannot unmount it
// at once (Home, while its screen is frozen on the way out).
export type TrailerHandle = {cmd: (c: 'mute' | 'unmute' | 'pause' | 'play' | 'stop') => void};

const errText = (e: OnVideoErrorData) => {
  const x = (e && (e as {error?: Record<string, unknown>}).error) || {};
  return String(x.errorCode || '') + ' ' + String(x.errorString || x.errorException || x.error || 'player error');
};

export default function TrailerFrame({
  trailer,
  muted,
  style,
  onState,
  handle,
  hero = false,
}: {
  trailer: ResolvedTrailer;
  muted: boolean;
  style?: StyleProp<ViewStyle>;
  onState: (s: TrailerState) => void;
  // Written with a `cmd` the owner can call (mute/unmute) without re-rendering.
  handle?: React.MutableRefObject<TrailerHandle | null>;
  // the billboard: the lower bitrate cap, and no claim on the audio focus
  hero?: boolean;
}) {
  const [src, setSrc] = useState<ResolvedTrailer>(trailer);
  const [mutedNow, setMutedNow] = useState(muted);
  const [paused, setPaused] = useState(false);
  const [stopped, setStopped] = useState(false);
  const started = useRef(false);
  const pos = useRef(0);
  const retried = useRef(false);
  const resumeAt = useRef(0);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  useEffect(() => setMutedNow(muted), [muted]);

  if (handle) {
    handle.current = {
      cmd: c => {
        if (c === 'mute') setMutedNow(true);
        else if (c === 'unmute') setMutedNow(false);
        else if (c === 'pause') {
          setPaused(true);
          if (started.current) onState('paused');
        } else if (c === 'play') {
          setPaused(false);
          if (started.current) onState('playing');
        }
        else if (c === 'stop') setStopped(true);
      },
    };
  }

  const onProgress = useCallback(
    (p: OnProgressData) => {
      pos.current = p.currentTime || 0;
      if (!started.current && p.currentTime > 0) {
        started.current = true;
        console.log('[trailer] playing', src.source, src.kind, src.quality);
        track('feat', {f: 'trailer_source', s: src.source});
        onState('playing');
      }
    },
    [onState, src],
  );

  const onError = useCallback(
    async (e: OnVideoErrorData) => {
      const reason = errText(e).slice(0, 100);
      console.log('[trailer] player error', src.source, reason);
      // A YouTube stream turned away part-way (403 after about a minute on
      // some videos): resolve the same video again, once, and carry on from
      // where it was.
      if (src.source === 'youtube' && started.current && !retried.current) {
        retried.current = true;
        const at = pos.current;
        const next = await refreshTrailer(src);
        if (gone.current) return;
        if (next) {
          resumeAt.current = at;
          setSrc(next);
          return;
        }
      }
      trailerPlayFailed(src, reason);
      onState('error');
    },
    [onState, src],
  );

  // one object per stream, so a re-render (mute, pause) never looks like a new source
  const source = useMemo(
    () => ({
      uri: src.uri,
      type: src.type,
      headers: src.headers,
      startPosition: resumeAt.current > 0 ? Math.round(resumeAt.current * 1000) : undefined,
    }),
    [src],
  );

  if (stopped) return <View style={[styles.wrap, style]} pointerEvents="none" />;
  return (
    // pointerEvents none + not focusable: the D-pad never lands on the video —
    // the app's own buttons stay in charge.
    <View style={[styles.wrap, style]} pointerEvents="none">
      <Video
        key={src.uri}
        source={source}
        style={styles.video}
        muted={mutedNow}
        volume={mutedNow ? 0 : 1}
        paused={paused}
        repeat={false}
        controls={false}
        resizeMode="cover"
        // (ignored on Android by this version of the library, which always makes a SurfaceView)
        viewType={ViewType.SURFACE}
        maxBitRate={hero ? MAX_BITRATE_HERO : MAX_BITRATE_SHEET}
        shutterColor="transparent"
        focusable={false}
        // a muted billboard must not take the audio focus from anything
        disableFocus={hero}
        playInBackground={false}
        progressUpdateInterval={500}
        onLoad={() => onState('ready')}
        onProgress={onProgress}
        onEnd={() => onState('ended')}
        onError={onError}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {overflow: 'hidden', backgroundColor: '#000'},
  video: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0},
});
