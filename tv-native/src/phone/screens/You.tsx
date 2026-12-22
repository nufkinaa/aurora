// You: your face, and the few things that are about you and not about a title.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useApp} from '../../AppContext';
import {api, getAuthMode, Profile} from '../../api';
import {useMe, useNewUnseen} from '../../navSection';
import {openChildMode, openPanel} from '../../overlay';
import {fetchRemark} from '../../remark';
import {loadRecentProfiles} from '../../storage';
import {setNextFace} from '../auth/state';
import {pushPhone} from '../nav';
import FaceSheet from '../settings/FaceSheet';
import {signOut, useUser} from '../settings/server';
import {useVisits} from '../tabs';
import {useDockSpace} from '../ui/Dock';
import Face from '../ui/Face';
import Line from '../ui/Line';
import Tap from '../ui/Tap';
import Top, {useBarBottom, useTop} from '../ui/Top';
import {colors, EASE, motion, space, type} from '../theme';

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

export default function You() {
  const {profileId, switchProfile} = useApp();
  const me = useMe(profileId);
  const {user, waiting} = useUser(profileId);
  const news = useNewUnseen();
  const top = useTop();
  const kids = !!me?.kids;
  const closed = getAuthMode() === 'closed';
  const visit = useVisits('you');
  const others = useOthers(profileId, !!me && !kids && !closed, visit);
  const leave = (to: string | null) => {
    setNextFace(to);
    switchProfile();
  };
  return (
    <View style={s.root}>
      <ScrollView onScroll={top.onScroll} scrollEventThrottle={32} contentContainerStyle={{paddingTop: useBarBottom() + 14, paddingBottom: useDockSpace(), paddingHorizontal: space.page}}>
        <Tap flat hitSlop={0} uiId="settings.face" accessibilityRole="button" accessibilityLabel={`${me?.name || 'You'}, change your name and face`} onPress={() => me && openPanel(<FaceSheet me={me} />)} style={s.head}>
          <Face who={me} size={64} alive />
          <Text style={[type.page, s.name]} numberOfLines={2}>
            {me?.name || 'You'}
          </Text>
        </Tap>
        {news ? <Line icon="new" label="What's new" uiId="you.new" right={<View style={s.dot} />} onPress={() => pushPhone('WhatsNew')} /> : null}
        <Line icon="gear" label="Settings" uiId="you.settings" onPress={() => pushPhone('Settings')} />
        <Line icon="child" label={kids ? 'Leave Children mode' : 'Children mode'} uiId="child.open" onPress={openChildMode} style={s.apart} />
        {/* (these come together: a face that came later would push the others from under a finger) */}
        {kids || !others || waiting ? null : (
          <View style={s.apart}>
            {others.map(p => (
              <Line key={p.id} lead={<Face who={p} size={30} />} label={p.name} says={`Switch to ${p.name}`} uiId="you.switch" onPress={() => leave(p.id)} />
            ))}
            {closed ? null : <Line icon="switch" label={others.length ? 'Someone else' : 'Switch profile'} uiId="you.switch" onPress={() => leave(null)} />}
            {user || closed ? <Line icon="out" label="Sign out" uiId="you.signout" onPress={() => signOut(switchProfile)} /> : null}
          </View>
        )}
        <Voice key={visit} profileId={profileId} />
      </ScrollView>
      <Top bar={top} />
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  head: {flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 8, marginBottom: 18},
  name: {flex: 1},
  apart: {marginTop: 26},
  voice: {marginTop: 20, marginHorizontal: 2},
  dot: {width: 9, height: 9, borderRadius: 5, backgroundColor: colors.good},
});
