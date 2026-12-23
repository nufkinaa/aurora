// The player, on the TV and on the phone: the film, the subtitles over it, and the face each of the two
// draws around them. What it does is in parts/, each file one thing, over one shared session.
import React from 'react';
import {Animated, StyleSheet, View} from 'react-native';
import Video, {BufferingStrategyType, SelectedTrackType} from 'react-native-video';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useApp} from '../AppContext';
import type {RootStackParamList} from '../navigation';
import type {PhoneShell} from '../phone/player/usePhoneShell';
import {useAudioFx} from '../playerOptions';
import {cueBottomFor, cueLook, readStyle, tvCue} from '../subStyle';
import theme, {useTvMetrics} from '../theme';
import {useRouteShown} from '../useRouteShown';
import type * as TvFace from './face/Face';
import Cues from './face/Cues';
import {Live} from './liveValue';
import {useArm} from './parts/arm';
import {addBar, useBar} from './parts/bar';
import {addEnd} from './parts/end';
import {addEvents} from './parts/events';
import {useKeys} from './parts/keys';
import {addLabel} from './parts/label';
import {useLoad} from './parts/load';
import {addNext, useNext} from './parts/next';
import {usePictures} from './parts/pictures';
import {useRemote} from './parts/remote';
import {addRepair, useRepair} from './parts/repair';
import {addReport, useReport} from './parts/report';
import {addScrub, useScrub} from './parts/scrub';
import {addSeek} from './parts/seek';
import {addSkips, useSkips} from './parts/skips';
import {addSleeping, useSleeping} from './parts/sleeping';
import {NO_NATIVE_TEXT, useSource} from './parts/source';
import {addStream} from './parts/stream';
import {addSubtitles, trackOn, useSubtitles} from './parts/subtitles';
import {addSwarm, useSwarm} from './parts/swarm';
import {addTogether, useTogether} from './parts/together';
import {PHONE, Session, useSession} from './session';
import {tuning} from './tuning';

export const PARTS = [addBar, addLabel, addReport, addStream, addSwarm, addSeek, addScrub, addSubtitles, addSkips, addNext, addEnd, addSleeping, addTogether, addRepair, addEvents];

// (only one of the two faces is ever loaded)
const face = () => require('./face/Face') as typeof TvFace;
const PhoneLayer = PHONE ? (require('../phone/player/PhoneLayer') as typeof import('../phone/player/PhoneLayer')).default : null;
const usePhone: (p: Session) => PhoneShell | null = PHONE ? require('../phone/player/usePhoneShell').usePhoneShell : () => null;

type Of = {p: Session; shell: PhoneShell | null};
export function Film({p, source, shell}: Of & {source: React.ComponentProps<typeof Video>['source']}) {
  const s = p.s;
  // The player's surface is there before the film: made while the screen still changes its rate.
  const early = !!s.item && !p.steps.ask && !p.stream && tuning().headStart;
  if (s.error || s.loadErr || !(s.uri || early)) return null;
  const film = (
    <Video
      ref={p.video}
      source={source}
      bufferingStrategy={p.lowRam ? BufferingStrategyType.DEPENDING_ON_MEMORY : BufferingStrategyType.DEFAULT}
      style={styles.film}
      paused={s.paused}
      // (left out, the library keeps the screen lit all night over a film that stands, or that stopped and
      // did not come back. With others it stays lit: it goes on when they do.)
      preventsDisplaySleepDuringVideoPlayback={(!s.paused && !s.stop) || !!p.ours()}
      rate={s.rate}
      resizeMode={shell ? shell.resizeMode : 'contain'}
      progressUpdateInterval={1000}
      selectedTextTrack={NO_NATIVE_TEXT}
      selectedAudioTrack={s.track != null ? {type: SelectedTrackType.INDEX, value: s.track} : undefined}
      showNotificationControls={PHONE}
      onLoad={p.onLoad}
      onReadyForDisplay={() => {
        console.log(`[player] ready at ${p.cur.toFixed(1)}`);
        // (the film's own first picture, while the place it goes to is still to be sought)
        if (p.resumeAt <= 0) p.firstPicture();
      }}
      onProgress={p.onProgress}
      onEnd={p.onEnd}
      onError={p.failed}
      onBuffer={({isBuffering}) => {
        console.log(`[player] buffering ${isBuffering ? 'on' : 'off'} at ${p.cur.toFixed(1)}`);
        p.waits = isBuffering;
        p.set({buffering: isBuffering});
        p.noteBuffering(isBuffering);
      }}
      {...shell?.film}
    />
  );
  return shell ? <Animated.View style={[styles.film, {transform: [{translateY: shell.lift}]}]}>{film}</Animated.View> : film;
}

/** The subtitles. Where they stand each of the two knows for itself. */
export function Subtitles({p, shell}: Of) {
  const s = p.s;
  const {height} = useTvMetrics();
  if (!s.uri || s.error || s.loadErr || s.ended) return null;
  if (shell && s.seekPreview != null) return null; // (a finger moves the marker: the picture of that second stands there)
  const on = trackOn(p);
  const style = readStyle(s.prefs);
  const place = shell ? shell.words(style) : {bottom: cueBottomFor(style.subPos, face().cueRoom(p), height), ...face().cueBeside(p, tvCue(style.subSize))};
  return <Cues cues={s.cues} time={p.time} rate={s.rate} late={on ? s.delays[on.url] || 0 : 0} look={cueLook(style)} {...place} />;
}

export default function Player({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Player'>) {
  const {profileId} = useApp();
  const p = useSession(route.params, navigation, profileId, PARTS);
  const s = p.s;
  useBar(p);
  useReport(p);
  useLoad(p);
  useSwarm(p);
  useArm(p);
  useSkips(p);
  useNext(p);
  useSubtitles(p);
  usePictures(p);
  useScrub(p);
  useRepair(p);
  useTogether(p);
  useSleeping(p);
  useRemote(p);
  useKeys(p);
  useRouteShown(!!s.uri && !s.buffering);
  const source = useSource(p);
  const fxWhy = useAudioFx(s.prefs.nightMode === true, s.prefs.dialogueBoost === true);
  const shell = usePhone(p);
  return (
    <View style={styles.root}>
      <Film p={p} source={source} shell={shell} />
      {PhoneLayer && shell ? (
        <>
          <Subtitles p={p} shell={shell} />
          <PhoneLayer p={p} shell={shell} fxWhy={fxWhy} />
        </>
      ) : (
        <>
          {React.createElement(face().default, {p, fxWhy})}
          {/* over the shade under the bar, or its words go grey; away while a picture stands where they are */}
          {s.pictured ? <Live value={p.marker}>{m => (m?.thumb ? null : <Subtitles p={p} shell={null} />)}</Live> : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: theme.colors.black},
  film: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0},
});
