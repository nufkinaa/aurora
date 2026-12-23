// Before the first picture: the title's own art and name, and the light that comes up along the horizon
// while the film is on its way. Also where one that does not play says so, and what can be done.
import React, {useEffect, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import type {HeroItem} from '../../api';
import {imdbOf} from '../../leadWords';
import {canNavigate} from '../../navLock';
import {canLower, tryLoading} from '../../playback/parts/asks';
import {nameOf} from '../../playback/parts/label';
import {swarmNow} from '../../playback/parts/swarm';
import {NO_FILE, Session} from '../../playback/session';
import {onMessage} from '../../realtime';
import {colors, size, type} from '../theme';
import Btn from '../ui/Btn';
import {Art, Name} from '../ui/Hero';
import {Heading} from './Controls';
import {ON_FILM, Place, shade} from './look';
import {OnFilm} from './pieces';

// Most films are there before the first of these: nothing is said for them.
const SAY_MS = 2000;
const LONG_MS = 14000;
const LIGHT_MS = 900;
const EDGE = 0.11; // the horizon's height, of the screen's

/** The title, as its pictures know it. */
export const titleOf = (p: Session) => {
  const it = p.s.item;
  return (it?.imdbId || it?.backdrop ? it : {...it, imdbId: p.stream?.imdbId, backdrop: p.stream?.backdrop, cover: it?.cover || p.stream?.cover}) as HeroItem;
};

/** The film on its way: a light that gets near the end of the line and never says it is there. */
const useDawn = (on: boolean) => {
  const [share, setShare] = useState(0);
  useEffect(() => {
    if (!on) return;
    const next = () => setShare(v => v + (0.92 - v) * 0.16);
    const first = setTimeout(next, 60);
    const t = setInterval(next, LIGHT_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [on]);
  return share;
};

export default function Stage({p, place}: {p: Session; place: Place}) {
  const {loadErr, error, slow, onServer, note} = p.s;
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    const one = setTimeout(() => setWaited(1), SAY_MS);
    const two = setTimeout(() => setWaited(2), LONG_MS);
    return () => {
      clearTimeout(one);
      clearTimeout(two);
    };
  }, []);
  const wrong = loadErr ? loadErr.title : error;
  const again = loadErr ? loadErr.retry !== false : error !== NO_FILE;
  // No answer at all: the line is to blame, and when it is back the film starts without being asked.
  const noLine = !!loadErr && again && /^(Cannot reach server|No server configured)?$/.test(loadErr.detail || '');
  useEffect(() => (noLine ? onMessage('welcome', () => tryLoading(p)) : undefined), [p, noLine]);
  const detail = noLine ? 'It starts by itself when the connection is back' : loadErr?.detail;
  const swarm = p.isTorrent && !wrong ? swarmNow(p) : null;
  const words =
    slow === 'big'
      ? 'It may be too big for this connection'
      : slow
        ? 'This one takes longer than usual'
        : swarm
          ? swarm.title
          : waited < 2
            ? onServer && !p.codec.startsWith('copy')
              ? 'Preparing it for this screen'
              : 'Getting it ready'
            : 'This one takes longer than usual. Aurora is on it';
  const sub = swarm?.sub || note?.text;
  const share = useDawn(!wrong);
  const it = titleOf(p);
  const foot = Math.round(place.height * EDGE);
  return (
    <View style={s.stage}>
      <View style={[s.sky, {bottom: foot - size.bend}]}>
        <Art item={it} share={share} bend={size.bend} />
        <View style={[s.fill, wrong ? s.closed : s.dim]} pointerEvents="none" />
      </View>
      {wrong ? null : (
        <View style={[s.say, {paddingHorizontal: place.side, paddingBottom: foot, paddingTop: place.wide ? 0 : place.top}]} pointerEvents="box-none">
          <Name key={imdbOf(it) || ''} name={nameOf(p)} imdb={imdbOf(it)} />
          <View style={s.words}>
            {waited || slow ? <OnFilm>{words}</OnFilm> : null}
            {sub && waited ? (
              <Text style={[type.body, ON_FILM, s.sub]} numberOfLines={2}>
                {sub}
              </Text>
            ) : null}
          </View>
          {slow ? (
            <View style={s.acts}>
              <Btn small primary uiId="player.slowstart.wait" label="Keep waiting" onPress={p.keepWaiting} />
              {canLower(p) ? <Btn small uiId="player.slowstart.lower" label="Lighter picture" onPress={() => p.lower()} /> : null}
            </View>
          ) : null}
        </View>
      )}
      {wrong ? (
        <View style={[s.say, {paddingHorizontal: place.side}]} accessibilityLiveRegion="polite">
          <Text style={[type.sheet, s.middle]}>{wrong}</Text>
          {detail ? <Text style={[type.body, s.middle, s.detail]}>{detail}</Text> : null}
          <View style={s.acts}>
            {loadErr?.again ? <Btn primary uiId="player.getagain" label="Get it again" onPress={() => canNavigate(p.navigation) && p.navigation.replace('Detail', {item: loadErr.again!, save: true})} /> : null}
            {again ? <Btn primary uiId="player.retry" label="Try again" onPress={() => tryLoading(p)} /> : null}
            <Btn quiet={again || !!loadErr?.again} uiId="player.back" label="Back" onPress={p.leave} />
          </View>
        </View>
      ) : null}
      <View style={s.head} pointerEvents="box-none">
        <Heading p={p} place={place} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  fill: {...StyleSheet.absoluteFill},
  stage: {...StyleSheet.absoluteFill, backgroundColor: colors.bg},
  sky: {position: 'absolute', top: 0, left: 0, right: 0},
  // (past the line too, over the light's own halo: it is the colour of the ground there)
  dim: {bottom: -80, backgroundColor: 'rgba(7,7,13,0.42)'},
  closed: {backgroundColor: shade.closed},
  head: {position: 'absolute', top: 0, left: 0, right: 0},
  say: {...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center'},
  words: {minHeight: 72, marginTop: 20, alignItems: 'center', maxWidth: 420},
  sub: {color: '#d9d7e8', textAlign: 'center', marginTop: 4},
  middle: {textAlign: 'center', maxWidth: 420},
  detail: {marginTop: 8},
  acts: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 18},
});
