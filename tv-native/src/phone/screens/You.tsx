// You: your face, what you've watched, your year and your taste, the groups of Settings, and the way
// out last. The same page as the website's on a phone (public/js/screens/you.js).
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, ScrollView, StyleSheet, Text, useWindowDimensions, View} from 'react-native';
import {useApp} from '../../AppContext';
import {api, getAuthMode, HeroItem, Mine, Profile} from '../../api';
import {ageWords} from '../../childMode';
import {useMe, useNewUnseen} from '../../navSection';
import {openChildMode, openPanel, openReport} from '../../overlay';
import {registerProfileCache} from '../../profileScope';
import {fetchRemark} from '../../remark';
import {pushScreen} from '../../rootNav';
import {loadRecentProfiles} from '../../storage';
import {setNextFace} from '../auth/state';
import {pushPhone} from '../nav';
import FaceSheet from '../settings/FaceSheet';
import Groups from '../settings/Groups';
import {Go, Part} from '../settings/parts';
import {signOut, useUser} from '../settings/server';
import {itemOf} from '../settings/Watched';
import {useVisits} from '../tabs';
import Bone from '../ui/Bone';
import {cardWidth} from '../ui/Card';
import {useDockSpace} from '../ui/Dock';
import Face from '../ui/Face';
import Line from '../ui/Line';
import Shelf from '../ui/Shelf';
import Tap from '../ui/Tap';
import Top, {useBarBottom, useTop} from '../ui/Top';
import {colors, EASE, motion, radius, space, type} from '../theme';

/** The other people who use this phone, the last one first: one press asks for their password. */
function useOthers(profileId: string, on: boolean, visit: number) {
  const [others, setOthers] = useState<Profile[] | null>(null);
  useEffect(() => {
    let live = true;
    if (on)
      Promise.all([api.profiles(), loadRecentProfiles()])
        .then(([all, ids]) => live && setOthers(ids.flatMap(id => all.filter(p => p.id === id && id !== profileId && !p.locked)).slice(0, 3)))
        .catch(() => live && setOthers(was => was || []));
    return () => {
      live = false;
    };
  }, [profileId, on, visit]);
  return on ? others : [];
}

/** Aurora's line about you. It stands last, so nothing moves when it comes. */
function Voice({profileId}: {profileId: string}) {
  const [text, setText] = useState('');
  const seen = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let live = true;
    fetchRemark(profileId).then(
      t => {
        if (!live || !t) return;
        setText(t);
        Animated.timing(seen, {toValue: 1, duration: motion.in, easing: EASE, useNativeDriver: true}).start();
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [profileId, seen]);
  return text ? <Animated.Text style={[type.body, s.voice, {opacity: seen}]}>{text}</Animated.Text> : null;
}

// What you watched and how much, as the server last told it: there at once, asked for again at each visit.
let last: Mine | null = null;
registerProfileCache('phone/You', () => {
  last = null;
});
function useMine(profileId: string, visit: number) {
  const [mine, setMine] = useState<Mine | null | 'none'>(last);
  useEffect(() => {
    let live = true;
    api.mine(profileId).then(
      m => {
        if (!live) return;
        setMine(was => (JSON.stringify(m) === JSON.stringify(was) ? was : m));
        last = m;
      },
      () => live && setMine(was => was || 'none'),
    );
    return () => {
      live = false;
    };
  }, [profileId, visit]);
  return mine;
}
const MOST = 15;
const many = (n: number, one: string) => `${n.toLocaleString('en')}\u00a0${one}${n === 1 ? '' : 's'}`;
/** "41 movies · 9 shows · 312 hours" */
export const sumsOf = ({movies = 0, shows = 0, sec = 0}: Mine) =>
  [movies && many(movies, 'movie'), shows && many(shows, 'show'), sec >= 3600 && many(Math.round(sec / 3600), 'hour')].filter(Boolean).join(' \u00b7 ');
const openTitle = (item: HeroItem) => pushScreen('Detail', {item});
const openWatched = () => pushPhone('Settings', {page: 'watched'});

/** What you've watched. While it is first asked for its place is kept. */
function Seen({mine}: {mine: Mine | null}) {
  const w = cardWidth(useWindowDimensions().width);
  const items = useMemo(() => (mine?.items || []).filter(i => i.libraryId || i.imdbId).slice(0, MOST).map(itemOf), [mine]);
  if (items.length) return <Shelf title="What you've watched" items={items} onPress={openTitle} onAll={openWatched} uiIdAll="settings.history" />;
  if (mine) return null;
  return (
    <View style={s.coming}>
      <Bone w="52%" h={22} />
      <View style={s.bones}>
        {[0, 1, 2].map(i => (
          <Bone key={i} w={w} h={w * 1.5} r={radius.picture} />
        ))}
      </View>
    </View>
  );
}

export default function You() {
  const {profileId, switchProfile} = useApp();
  const me = useMe(profileId);
  const {user, waiting} = useUser(profileId);
  const news = useNewUnseen();
  const top = useTop();
  const kids = me?.kids || null;
  const closed = getAuthMode() === 'closed';
  const visit = useVisits('you');
  const others = useOthers(profileId, !!me && !kids && !closed, visit);
  const said = useMine(profileId, visit);
  const mine = said === 'none' ? {items: []} : said;
  const sums = mine ? sumsOf(mine) : '';
  const leave = (to: string | null) => {
    setNextFace(to);
    switchProfile();
  };
  // (above, where the dot on your face is seen to lead, for as long as there is news)
  const whatsNew = <Go icon="new" label="What's new" uiId="you.new" right={news ? <View style={s.dot} accessibilityLabel="New" /> : null} onPress={() => pushPhone('WhatsNew')} />;
  return (
    <View style={s.root}>
      <ScrollView onScroll={top.onScroll} scrollEventThrottle={32} showsVerticalScrollIndicator={false} contentContainerStyle={{paddingTop: useBarBottom() + 14, paddingBottom: useDockSpace()}}>
        <Tap flat hitSlop={0} uiId="settings.face" accessibilityRole="button" accessibilityLabel={`${me?.name || 'You'}, change your name and face`} onPress={() => me && openPanel(<FaceSheet me={me} />)} style={s.head}>
          <Face who={me} size={72} alive />
          <View style={s.name}>
            <Text style={type.page} numberOfLines={2}>
              {me?.name || 'You'}
            </Text>
            {sums ? <Text style={type.small}>{sums}</Text> : null}
          </View>
          <Text style={s.edit}>Edit</Text>
        </Tap>
        <Seen mine={mine} />
        <View style={s.lines}>
          <Part>
            {news ? whatsNew : null}
            {said === 'none' || mine?.items.length ? <Go icon="calendar" uiId="settings.wrapped" label="Your year in Aurora" onPress={() => pushPhone('Wrapped')} /> : null}
            <Go icon="heart" uiId="settings.taste" label="Your taste" value={mine?.loved ? `${mine.loved} loved` : mine?.loved === 0 ? 'Pick a few you loved' : null} onPress={() => pushPhone('Taste')} />
          </Part>
          <Groups profileId={profileId} child={!!kids} />
          {/* (these come together: a face that came later would push the others from under a finger) */}
          {(!kids && !others) || waiting ? null : (
            <>
              <Part>
                <Go icon="child" label={kids ? 'Leave Children mode' : 'Children mode'} uiId="child.open" value={kids ? ageWords(kids.maxAge) : 'Off'} onPress={openChildMode} />
                {(kids ? [] : others!).map(p => (
                  <Line key={p.id} lead={<Face who={p} size={30} />} label={p.name} says={`Switch to ${p.name}`} uiId="you.switch" onPress={() => leave(p.id)} />
                ))}
                {closed || kids ? null : <Line icon="switch" label={others!.length ? 'Someone else' : 'Switch profile'} uiId="you.switch" onPress={() => leave(null)} />}
              </Part>
              <Part>
                {news ? null : whatsNew}
                <Go icon="report" label="Report a problem" uiId="you.report" onPress={() => openReport()} />
              </Part>
              {!kids && (user || closed) ? (
                <Part>
                  <Line icon="out" label="Sign out" uiId="you.signout" onPress={() => signOut(switchProfile)} />
                </Part>
              ) : null}
            </>
          )}
          <Voice key={visit} profileId={profileId} />
        </View>
      </ScrollView>
      <Top bar={top} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  head: {flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 8, marginBottom: 22, paddingHorizontal: space.page},
  name: {flex: 1, minWidth: 0},
  edit: {...type.buttonSmall, color: colors.textDim},
  coming: {paddingHorizontal: space.page, marginBottom: space.row, overflow: 'hidden'},
  bones: {flexDirection: 'row', gap: space.gap, marginTop: 14, marginBottom: 16},
  lines: {paddingHorizontal: space.page},
  voice: {marginHorizontal: 2},
  dot: {width: 9, height: 9, borderRadius: 5, backgroundColor: colors.good},
});
