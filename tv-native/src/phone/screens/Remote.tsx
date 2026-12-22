// The remote: what your TV plays, and a pad that walks its screen. Upright one of the two shows, sideways
// both. Everything here is a command to the TV (remote/controller.ts); it answers, and says how it is
// every second while this screen is open.
import React, {useCallback, useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {RouteProp, useRoute} from '@react-navigation/native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useApp} from '../../AppContext';
import {useMe} from '../../navSection';
import {isOpen} from '../../realtime';
import {PLAY_ON} from '../../remote/playOnWords';
import {pushPhone, usePNav} from '../nav';
import {devicesHeard, householdOn, useDevices, useDeviceState} from '../remote/controller';
import Idle from '../remote/Idle';
import {DeviceLines, DeviceSheet, NameSheet, SoundSheet, SubtitleSheet} from '../remote/Lists';
import Pad from '../remote/Pad';
import Playing from '../remote/Playing';
import {continueHere} from '../remote/playOnTv';
import {autoPick, howToGetOne, newsOf, volumeOk} from '../remote/remoteRules';
import {Tv, useTv} from '../remote/useTv';
import {colors, FIXED, space, type} from '../theme';
import {IconBtn} from '../ui/Btn';
import Empty from '../ui/Empty';
import Icon from '../ui/Icon';
import Menu from '../ui/Menu';
import Tap from '../ui/Tap';
import Track from '../ui/Track';
import Words from '../ui/Words';

const LAST_KEY = 'aurora.phone.remote.last';
const LINE_MS = 2000;
const TOP = 60;
const VIEWS: {key: 'now' | 'pad'; label: string}[] = [
  {key: 'now', label: 'Playing'},
  {key: 'pad', label: 'Pad'},
];
type Asks = 'subs' | 'sound' | 'device' | 'more' | 'name' | null;

const Volume = ({tv}: {tv: Tv}) => {
  const {level} = tv.d!.state!.volume!;
  return (
    <View style={s.volume}>
      <IconBtn icon={tv.muted ? 'volumeOff' : 'volume'} uiId="remote.mute" says={tv.muted ? 'Unmute' : 'Mute'} onPress={tv.mute} />
      <IconBtn icon="minus" uiId="remote.volume" says="Volume down" onPress={() => tv.volume(-1)} />
      <View style={s.level}>{typeof level === 'number' ? <Track share={tv.muted ? 0 : level} /> : null}</View>
      <IconBtn icon="plus" uiId="remote.volume" says="Volume up" onPress={() => tv.volume(1)} />
    </View>
  );
};

export default function Remote() {
  const navigation = usePNav();
  const {params} = useRoute<RouteProp<{Remote: {deviceId?: string} | undefined}, 'Remote'>>();
  const {profileId} = useApp();
  const me = useMe(profileId || '');
  const safe = useSafeAreaInsets();
  const {width, height} = useWindowDimensions();
  const both = width > height;
  const short = both && height < 520;
  const side = space.page + (both ? Math.max(safe.left, safe.right) : 0);

  // ---- which TV ----
  const list = useDevices();
  const [asked, setAsked] = useState(params?.deviceId || null);
  const [id, setId] = useState(asked);
  const [last, setLast] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    AsyncStorage.getItem(LAST_KEY).then(setLast, () => setLast(null));
  }, []);
  const best = last === undefined ? id : autoPick(list, id, last, !!asked);
  useEffect(() => {
    if (best !== id) setId(best);
  }, [best, id]);
  const choose = useCallback((to: string) => {
    setAsked(null);
    setId(to);
    AsyncStorage.setItem(LAST_KEY, to).catch(() => {});
  }, []);
  const state = useDeviceState(id);
  const d = list.find(x => x.deviceId === id) || null;
  const heard = d ? state || d.state || null : null;
  const tv = useTv(d, heard);
  const now = heard?.now || null;

  // (the line to the server, here again or gone)
  const [online, setOnline] = useState(isOpen);
  useEffect(() => {
    const t = setInterval(() => setOnline(isOpen()), LINE_MS);
    return () => clearInterval(t);
  }, []);

  const [view, setView] = useState<'now' | 'pad'>('now');
  const [asks, setAsks] = useState<Asks>(null);
  const done = () => setAsks(null);
  const leave = () => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('Home' as never));
  const [head, setHead] = useState(TOP); // the bar and the news under it: the picture begins behind them
  const none = !list.length;
  const looking = none && online && !devicesHeard();
  const news = newsOf(online, id, d, !none);
  const steers = !!d && d.caps?.navigate !== false;
  const pad = steers && (both || view === 'pad');
  const pair = {label: 'Sign in a TV', uiId: 'phone.remote.pair', onPress: () => pushPhone('PairTv', {code: null})};
  const one = !d || list.length < 2; // nothing to choose from up there

  return (
    <View style={[s.root, {paddingTop: safe.top, paddingBottom: Math.max(safe.bottom, 14)}]}>
      <View style={s.over} onLayout={e => setHead(e.nativeEvent.layout.height)}>
        <View style={[s.top, short && s.topShort, {paddingHorizontal: side - 8}]}>
          <IconBtn icon="chevronDown" uiId="remote.close" says="Close the remote" color={colors.text} onPress={leave} />
          <Tap
            uiId="remote.device.open"
            disabled={one}
            accessibilityRole={one ? 'header' : 'button'}
            accessibilityLabel={`${d ? d.name : 'Your TVs'}${one ? '' : '. Choose another'}`}
            onPress={() => setAsks('device')}
            style={s.where}>
            <Text style={[type.name, s.device]} numberOfLines={1} maxFontSizeMultiplier={FIXED}>
              {d ? d.name : 'Your TVs'}
            </Text>
            {one ? null : <Icon name="chevronDown" size={17} />}
          </Tap>
          <IconBtn icon="more" uiId="remote.more" says="More" color={colors.text} onPress={() => setAsks('more')} />
        </View>
        {news ? (
          <Text style={[type.body, s.news]} accessibilityLiveRegion="polite">
            {news}
          </Text>
        ) : null}
      </View>

      {none ? (
        <ScrollView contentContainerStyle={s.none}>
          <Empty title={looking ? 'Looking for your TVs' : 'No TV is on'} text={looking ? null : howToGetOne(me?.name || '', householdOn())} action={looking ? undefined : pair} />
        </ScrollView>
      ) : !d ? (
        <ScrollView contentContainerStyle={{paddingHorizontal: side - 13}}>
          <DeviceLines list={list} onPick={choose} />
        </ScrollView>
      ) : (
        <View style={[s.body, both && {gap: Math.round(width * 0.05), paddingHorizontal: side}]}>
          {both || !pad ? (
            <View style={s.half}>
              {now ? (
                <Playing tv={tv} now={now} short={short} above={safe.top + head} width={both ? width / 2 : width} side={both ? 0 : side} onSubs={() => setAsks('subs')} onSound={() => setAsks('sound')} />
              ) : profileId ? (
                <Idle d={d} profileId={profileId} side={both ? 0 : side} />
              ) : null}
            </View>
          ) : null}
          {pad ? (
            <View style={[s.half, !both && {paddingHorizontal: side, paddingTop: 8}]}>
              <Pad press={tv.press} short={short} />
            </View>
          ) : null}
        </View>
      )}

      {none ? null : (
        <View style={[s.foot, {paddingHorizontal: side}]}>
          {volumeOk(d) ? <Volume tv={tv} /> : null}
          {!both && steers ? <Words words={VIEWS} value={view} onChange={setView} uiId="remote.view" /> : null}
        </View>
      )}

      <SubtitleSheet visible={asks === 'subs' && !!now} onClose={done} tv={tv} now={now} />
      <SoundSheet visible={asks === 'sound' && !!now} onClose={done} tv={tv} now={now} />
      <DeviceSheet visible={asks === 'device'} onClose={done} list={list} value={id} onPick={choose} />
      <NameSheet visible={asks === 'name' && !!d} onClose={done} was={d?.name || ''} onSave={name => tv.cmd('rename', {name})} />
      <Menu
        visible={asks === 'more'}
        onClose={done}
        lines={[
          !!now && {label: PLAY_ON.continueHere(), sub: 'The TV pauses', icon: 'phone', uiId: 'remote.continuehere', onPress: () => void continueHere(d, now)},
          !!now && {label: 'Stop', icon: 'close', uiId: 'remote.stop', onPress: () => void tv.cmd('stop')},
          !!d && {label: 'Rename', icon: 'edit', uiId: 'remote.rename', onPress: () => setAsks('name')},
          {...pair, icon: 'tv'},
        ]}
      />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  over: {zIndex: 2},
  top: {minHeight: TOP, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  topShort: {minHeight: 48},
  where: {minWidth: 0, flexShrink: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10},
  device: {flexShrink: 1},
  news: {textAlign: 'center', paddingHorizontal: 24, paddingBottom: 10},
  body: {flex: 1, minHeight: 0, flexDirection: 'row'},
  half: {flex: 1, minWidth: 0},
  none: {flexGrow: 1, justifyContent: 'center'},
  foot: {alignItems: 'center', gap: 6, paddingTop: 12},
  volume: {width: '100%', maxWidth: 420, flexDirection: 'row', alignItems: 'center', gap: 6},
  level: {flex: 1, marginHorizontal: 6},
});
