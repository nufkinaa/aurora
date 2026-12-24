// Trailers, played by ExoPlayer (react-native-video). What plays was chosen beforehand
// (trailers.ts): Apple's HLS trailer, or a YouTube one resolved on this TV.
//
// The picture is a SurfaceView, on the billboard too: it sits BELOW the window, so the views
// drawn after it (dim, scrim, text) are blended over it, and neither rounded clipping nor an
// ancestor's opacity reaches it the same way on every Android.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {StyleSheet, View, ViewStyle, StyleProp} from 'react-native';
import Video, {OnBandwidthUpdateData, OnBufferData, OnPlaybackStateChangedData, OnProgressData, OnVideoErrorData, SelectedTrack, SelectedTrackType, ViewType} from 'react-native-video';
import {lastLineKbps} from '../av';
import {isOldTrailer, refreshTrailer, ResolvedTrailer, trailerPlayFailed} from '../trailers';
import {track} from '../usage';

// 'waiting': it stands still until more of it is here.
export type TrailerState = 'ready' | 'playing' | 'waiting' | 'ended' | 'error';

// Apple's playlists go up to 4K HEVC; a 4K decode under the UI janks a weak TV, so 1080p is the cap.
const MAX_BITRATE_HERO = 6_000_000;
const MAX_BITRATE_SHEET = 9_000_000;
// (a good line is supposed: the first pictures are the ones that are looked at, and on a bad line it is
// not here in time and the picture stays. Little ahead: it may be left at any moment.)
const HERO_BUFFERS = {initialBitrate: 9_000_000, minBufferMs: 8000, maxBufferMs: 20_000};
// The full screen's begins in the picture the line had room for when the last trailer played, or else a film,
// which comes from nearer. (Left to itself the player takes it for 1 Mbit/s after every start of Aurora, and
// the first ten seconds are a blur.)
let came = 0; // bit/s, by the player's own count
const sheetBuffers = () => ({initialBitrate: Math.min(came || (lastLineKbps() || 5000) * 1000, 13_000_000), minBufferMs: 15_000, maxBufferMs: 30_000});

// 'stop' ends the player's work for good, for an owner that cannot unmount it
// at once (Home, while its screen is frozen on the way out).
export type TrailerHandle = {cmd: (c: 'pause' | 'play' | 'stop') => void};

const NO_SOUND: SelectedTrack = {type: SelectedTrackType.DISABLED};
const ANY_SOUND = {type: 'auto'} as unknown as SelectedTrack;
const zoomed = (k: number): ViewStyle => {
  const over = `${(1 - k) * 50}%` as const;
  const all = `${k * 100}%` as const;
  return {position: 'absolute', left: over, top: over, width: all, height: all};
};

const ADDRESS = /IO_(BAD_HTTP_STATUS|FILE_NOT_FOUND)/; // (ExoPlayer's names: refused, or gone from this TV)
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
  // Written with a `cmd` the owner can call without re-rendering.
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

  if (handle) {
    handle.current = {
      cmd: c => {
        if (c === 'stop') setStopped(true);
        else setPaused(c === 'pause');
      },
    };
  }

  // (the player's own word: where it stands is only told twice a second)
  const onPlaying = useCallback(
    ({isPlaying}: OnPlaybackStateChangedData) => {
      if (!isPlaying) return;
      if (!started.current) {
        started.current = true;
        console.log('[trailer] playing', src.source, src.kind, src.quality);
        track('feat', {f: 'trailer_source', s: src.source});
      }
      onState('playing');
    },
    [onState, src],
  );
  const onBuffer = useCallback(
    ({isBuffering}: OnBufferData) => {
      waits.current = isBuffering;
      if (!started.current) return;
      if (isBuffering) onState('waiting');
      onPlace?.(pos.current, long.current, !isBuffering);
    },
    [onState, onPlace],
  );
  const onProgress = useCallback(
    (p: OnProgressData) => {
      pos.current = p.currentTime || 0;
      long.current = p.seekableDuration || 0;
      if (started.current) onPlace?.(pos.current, long.current, !waits.current);
    },
    [onPlace],
  );

  const onError = useCallback(
    async (e: OnVideoErrorData) => {
      const reason = errText(e).slice(0, 100);
      console.log('[trailer] player error', src.source, reason);
      // A YouTube stream turned away part-way (403 after about a minute on
      // some videos): resolve the same video again, once, and carry on from
      // where it was. (Not Home's: it would stand still for as long as that takes.)
      // The same for one that lay ready for a while and is refused before it began.
      const again = src.source === 'youtube' && (started.current || (ADDRESS.test(reason) && isOldTrailer(src)));
      if (!hero && again && !retried.current) {
        retried.current = true;
        onState('waiting');
        const at = pos.current;
        const next = await refreshTrailer(src);
        if (gone.current) return;
        if (next) {
          resumeAt.current = at;
          setSrc(next);
          return;
        }
      }
      trailerPlayFailed(src, reason, hero && again);
      onState('error');
    },
    [onState, src, hero],
  );

  // one object per stream, so a re-render (mute, pause) never looks like a new source
  const source = useMemo(
    () => ({
      uri: src.uri,
      type: src.type,
      headers: src.headers,
      bufferConfig: hero ? HERO_BUFFERS : sheetBuffers(),
      startPosition: resumeAt.current > 0 ? Math.round(resumeAt.current * 1000) : undefined,
    }),
    [src, hero],
  );

  const onLine = useCallback(
    ({bitrate}: OnBandwidthUpdateData) => {
      if (bitrate !== source.bufferConfig.initialBitrate) came = bitrate; // (until it has measured, it says what it was told)
    },
    [source],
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
        muted={muted}
        volume={muted ? 0 : 1}
        // (without sound is without a sound track: a receiver that is handed the film's own sound does not
        // know of a volume. "auto" is ours, in the patch of the library.)
        selectedAudioTrack={hero ? (muted ? NO_SOUND : ANY_SOUND) : undefined}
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
        onPlaybackStateChanged={onPlaying}
        onBuffer={onBuffer}
        reportBandwidth
        onBandwidthUpdate={onLine}
        onProgress={onProgress}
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
