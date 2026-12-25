// A copy saved on this phone, in the same player as everything else (player/saved.ts says what differs).
// `OfflinePlayerView` is also what the "Can't reach Aurora" screen plays a copy with, before anyone is
// signed in and without a navigator: it is told whose copy it is and what Back and Next do.
import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {RouteProp, useRoute} from '@react-navigation/native';
import {getActiveProfile} from '../../api';
import {Film, PARTS, Subtitles} from '../../playback/Player';
import {useArm} from '../../playback/parts/arm';
import {useBar} from '../../playback/parts/bar';
import {useKeys} from '../../playback/parts/keys';
import {usePictures} from '../../playback/parts/pictures';
import {useRepair} from '../../playback/parts/repair';
import {useScrub} from '../../playback/parts/scrub';
import {useSkips} from '../../playback/parts/skips';
import {useSleeping} from '../../playback/parts/sleeping';
import {useSource} from '../../playback/parts/source';
import {useSubtitles} from '../../playback/parts/subtitles';
import {Session, useSession} from '../../playback/session';
import {useAudioFx} from '../../playerOptions';
import {replacePhone, usePNav} from '../nav';
import {nextSaved} from '../offline/rules';
import {offlineFor, offlineForProfile, Saved} from '../offline/store';
import {SleepRow, SpeedRow} from '../player/GearPanel';
import {Said} from '../player/Panel';
import PhoneLayer from '../player/PhoneLayer';
import {addSaved, useSaved} from '../player/saved';
import {usePhoneShell} from '../player/usePhoneShell';
import {colors, space, type} from '../theme';
import Btn from '../ui/Btn';

type Nav = Session['navigation'];
type Props = {
  id: string;
  /** from its beginning */
  restart?: boolean;
  profileId: string | null;
  onBack: () => void;
  onNext: (id: string) => void;
  orient: (o: 'landscape' | 'portrait') => void;
  /** in the app: the screen's own navigation */
  navigation?: Nav;
};

export default function OfflinePlayer() {
  const {id, restart} = useRoute<RouteProp<{OfflinePlayer: {id: string; restart?: boolean}}, 'OfflinePlayer'>>().params;
  const navigation = usePNav();
  return (
    <OfflinePlayerView
      id={id}
      restart={restart}
      profileId={getActiveProfile()}
      onBack={() => navigation.goBack()}
      onNext={next => replacePhone(offlineFor(next)?.state === 'done' ? 'OfflinePlayer' : 'Player', {id: next})}
      orient={orientation => navigation.setOptions({orientation} as never)}
      navigation={navigation as unknown as Nav}
    />
  );
}

export function OfflinePlayerView(props: Props) {
  const {id, restart, profileId, onBack, onNext, orient, navigation} = props;
  const [again, setAgain] = useState(0);
  // Without a navigator the screen round it listens for Back too, and the last to listen is asked first:
  // this one comes a moment later, so its panels close before the player does.
  const [ready, setReady] = useState(!!navigation);
  useEffect(() => setReady(true), []);
  const mine = offlineForProfile(profileId);
  const copy = mine.find(x => x.id === id && x.state === 'done' && x.file) || null;
  const nav = {
    goBack: onBack,
    isFocused: () => navigation?.isFocused() ?? true,
    addListener: (name: never, fn: never) => navigation?.addListener(name, fn) ?? (() => {}),
    setOptions: ({orientation}: {orientation?: 'landscape' | 'portrait'}) => orientation && orient(orientation),
    replace: (name: string, params: {id: string}) => (name !== 'Player' ? replacePhone(name, params) : params.id === id ? setAgain(n => n + 1) : onNext(params.id)),
  } as unknown as Nav;
  if (!copy)
    return (
      <View style={s.gone}>
        <Text style={[type.sheet, s.words]}>This copy isn't on this phone any more</Text>
        <Btn uiId="player.back" label="Back" onPress={onBack} />
      </View>
    );
  if (!ready) return <View style={s.root} />;
  return <Copy key={`${id} ${again}`} copy={copy} restart={restart && !again} next={nextSaved(mine, copy)} profileId={profileId || copy.profileId} navigation={nav} />;
}

function Copy({copy: given, restart, next, profileId, navigation}: {copy: Saved; restart?: boolean; next: Saved | null; profileId: string; navigation: Nav}) {
  // (its own record changes as it plays: this sitting goes by the one it began with)
  const [copy] = useState(given);
  const [parts] = useState(() => [...PARTS, addSaved(given, next)]);
  const p = useSession({id: copy.id, title: copy.showTitle || copy.title, restart}, navigation, profileId, parts);
  useBar(p);
  useSaved(p, copy);
  useArm(p);
  useSkips(p);
  useSubtitles(p);
  usePictures(p);
  useScrub(p);
  useRepair(p);
  useSleeping(p);
  useKeys(p);
  const source = useSource(p);
  const fxWhy = useAudioFx(p.s.prefs.nightMode === true, p.s.prefs.dialogueBoost === true);
  const shell = usePhoneShell(p);
  const gear = (
    <>
      <SpeedRow p={p} />
      <SleepRow p={p} />
      <Said>This is the copy on this phone</Said>
    </>
  );
  return (
    <View style={s.root}>
      <Film p={p} source={source} shell={shell} />
      <Subtitles p={p} shell={shell} />
      <PhoneLayer p={p} shell={shell} fxWhy={fxWhy} gear={gear} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1, backgroundColor: '#000000'},
  gone: {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 18, padding: space.page, backgroundColor: colors.bg},
  words: {textAlign: 'center'},
});
