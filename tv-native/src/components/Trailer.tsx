// Trailers, played by ExoPlayer (react-native-video). What plays was chosen beforehand
// (trailers.ts): Apple's HLS trailer, or a YouTube one resolved on this TV.
//
// The picture is a SurfaceView, on the billboard too: it sits BELOW the window, so the views
// drawn after it (dim, scrim, text) are blended over it, and neither rounded clipping nor an
// ancestor's opacity reaches it the same way on every Android.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {StyleSheet, View, ViewStyle, StyleProp} from 'react-native';
import Video, {OnProgressData, OnVideoErrorData, SelectedTrack, SelectedTrackType, ViewType} from 'react-native-video';
import {refreshTrailer, ResolvedTrailer, trailerPlayFailed} from '../trailers';
import {track} from '../usage';

export type TrailerState = 'ready' | 'playing' | 'paused' | 'ended' | 'error';

// Apple's playlists go up to 4K HEVC; a 4K decode under the UI janks a weak TV, so 1080p is the cap.
const MAX_BITRATE_HERO = 6_000_000;
const MAX_BITRATE_SHEET = 9_000_000;
// (a good line is supposed: the first pictures are the ones that are looked at, and on a bad line it is
// not here in time and the picture stays. Little ahead: it may be left at any moment.)
const HERO_BUFFERS = {initialBitrate: 9_000_000, minBufferMs: 8000, maxBufferMs: 20_000};

// 'stop' ends the player's work for good, for an owner that cannot unmount it
// at once (Home, while its screen is frozen on the way out).
export type TrailerHandle = {cmd: (c: 'mute' | 'unmute' | 'pause' | 'play' | 'stop') => void};

const NO_SOUND: SelectedTrack = {type: SelectedTrackType.DISABLED};
const ANY_SOUND = {type: 'auto'} as unknown as SelectedTrack;
const zoomed = (k: number): ViewStyle => {
  const over = `${(1 - k) * 50}%` as const;
  const all = `${k * 100}%` as const;
  return {position: 'absolute', left: over, top: over, width: all, height: all};
};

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
  zoom = 1,
  onPlace,
}: {
  trailer: ResolvedTrailer;
  muted: boolean;
  style?: StyleProp<ViewStyle>;
  onState: (s: TrailerState) => void;
  // Written with a `cmd` the owner can call (mute/unmute) without re-rendering.
  handle?: React.MutableRefObject<TrailerHandle | null>;
  // Home's first screen (HeroTrailer.tsx): it waits for its owner's 'play', a lower bitrate cap, no
  // claim on the audio focus, and the TV may fall asleep under it
  hero?: boolean;
  // larger than its place, by this much
  zoom?: number;
  // twice a second once it plays: where it is and how long it is, in seconds, and whether it moves (it may
  // have to wait for the line)
  onPlace?: (at: number, of: number, runs: boolean) => void;
}) {
  const [src, setSrc] = useState<ResolvedTrailer>(trailer);
  const [mutedNow, setMutedNow] = useState(muted);
  const [paused, setPaused] = useState(hero);
  const [stopped, setStopped] = useState(false);
  const started = useRef(false);
  const pos = useRef(0);
  const long = useRef(0);
  const waits = useRef(false);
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
      long.current = p.seekableDuration || 0;
      if (!started.current && p.currentTime > 0) {
        started.current = true;
        console.log('[trailer] playing', src.source, src.kind, src.quality);
        track('feat', {f: 'trailer_source', s: src.source});
        onState('playing');
      }
      if (started.current) onPlace?.(pos.current, long.current, !waits.current);
    },
    [onState, onPlace, src],
  );
  const onBuffer = useCallback(
    (e: {isBuffering: boolean}) => {
      waits.current = e.isBuffering;
      if (started.current) onPlace?.(pos.current, long.current, !e.isBuffering);
    },
    [onPlace],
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
      ...(hero ? {bufferConfig: HERO_BUFFERS} : {}),
      startPosition: resumeAt.current > 0 ? Math.round(resumeAt.current * 1000) : undefined,
    }),
    [src, hero],
  );

  // (Home's: nothing of it is left, the picture stands behind it)
  if (stopped) return hero ? null : <View style={[styles.wrap, style]} pointerEvents="none" />;
  return (
    // pointerEvents none + not focusable: the D-pad never lands on the video —
    // the app's own buttons stay in charge.
    <View style={[styles.wrap, hero && styles.clear, style]} pointerEvents="none">
      <Video
        key={src.uri}
        source={source}
        style={zoom === 1 ? styles.video : zoomed(zoom)}
        muted={mutedNow}
        volume={mutedNow ? 0 : 1}
        // (without sound is without a sound track: a receiver that is handed the film's own sound does not
        // know of a volume. "auto" is ours, in the patch of the library.)
        selectedAudioTrack={hero ? (mutedNow ? NO_SOUND : ANY_SOUND) : undefined}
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
        preventsDisplaySleepDuringVideoPlayback={!hero}
        playInBackground={false}
        progressUpdateInterval={500}
        onLoad={() => onState('ready')}
        onProgress={onProgress}
        onBuffer={onBuffer}
        onEnd={() => onState('ended')}
        onError={onError}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {overflow: 'hidden', backgroundColor: '#000'},
  clear: {backgroundColor: 'transparent'},
  video: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0},
});
