// Settings, Subtitles: which language, how they look (on a picture, as you change them), how a film sounds.
// All of it follows the person to the TV and the website.
import React, {useEffect, useMemo, useState} from 'react';
import {StyleSheet, useWindowDimensions, View} from 'react-native';
import {api} from '../../api';
import {Sound, soundOf, soundPrefs, SOUNDS} from '../../audioFx';
import {CueText, useAudioFx} from '../../playerOptions';
import {ANY_LANG, BEHIND, behindOf, behindPrefs, COLOURS, LANGS, SIZES} from '../../settings';
import {Prefs} from '../../storage';
import {cueLook, readStyle} from '../../subStyle';
import Line from '../ui/Line';
import Pic from '../ui/Pic';
import {radius, ramp, space} from '../theme';
import {Choice, Part, Shared, Toggle} from './parts';

export default function Subtitles({prefs, save}: Shared) {
  const look = readStyle(prefs);
  // (what this phone can do, not what the last film's sound was)
  const cannot = useAudioFx(prefs.nightMode, prefs.dialogueBoost, {perFilm: false});
  return (
    <>
      <Part>
        <Toggle uiId="settings.subs.auto" label="Start with subtitles on" on={prefs.subsDefault} set={subsDefault => save({subsDefault})} />
        <Choice
          uiId="settings.subs.lang"
          label="Your language"
          sub="Aurora finds them when a title has none."
          options={[ANY_LANG, ...LANGS]}
          value={prefs.subLang}
          set={id => save({subLang: id as Prefs['subLang'], ...(prefs.subLang2 === id ? {subLang2: 'none'} : {})})}
        />
        {prefs.subLang === 'any' ? null : (
          <Choice uiId="settings.subs.lang" label="If there is none" options={[{id: 'none', label: 'Any language'}, ...LANGS.filter(l => l.id !== prefs.subLang)]} value={prefs.subLang2} set={id => save({subLang2: id as Prefs['subLang2']})} />
        )}
      </Part>
      <Part title="How they look">
        <Sample prefs={prefs} />
        <Choice uiId="settings.subs.size" label="Size" options={SIZES} value={look.subSize} set={id => save({subSize: id as Prefs['subSize']})} />
        <Choice uiId="settings.subs.color" label="Colour" options={COLOURS} value={look.subColor} set={id => save({subColor: id as Prefs['subColor']})} />
        <Choice uiId="settings.subs.bg" label="Behind the words" options={BEHIND} value={behindOf(look)} set={id => save(behindPrefs(id))} />
        <Toggle uiId="settings.subs.weight" label="Bold letters" on={look.subWeight === 'bold'} set={on => save({subWeight: on ? 'bold' : 'normal'})} />
        <Toggle uiId="settings.subs.pos" label="A little higher" sub="Clear of words that are part of the picture." on={look.subPos === 'raised'} set={on => save({subPos: on ? 'raised' : 'lower'})} />
      </Part>
      <Part title="Sound">
        {cannot ? <Line label="How a movie sounds" sub={cannot} value="Normal" disabled /> : <Choice uiId="settings.sound" label="How a movie sounds" options={SOUNDS} value={soundOf(prefs)} set={id => save(soundPrefs(id as Sound))} />}
      </Part>
    </>
  );
}

// The two lines as the player draws them, on a picture of something in the library: as wide as the phone.
const CUE = {S: 14, M: 18, L: 23, XL: 28};
const WIDEST = 520;
const Sample = React.memo(function Sample({prefs}: {prefs: Prefs}) {
  const {width: screen} = useWindowDimensions();
  const [imdb, setImdb] = useState('');
  useEffect(() => {
    let live = true;
    api
      .shelf('movie')
      .then(films => live && setImdb(films.find(x => x.imdbId)?.imdbId || ''))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const look = useMemo(() => cueLook(prefs), [prefs]);
  const edge = screen <= WIDEST;
  const w = edge ? screen : WIDEST;
  const size = CUE[prefs.subSize];
  return (
    <View style={[s.sample, {width: w, height: (w * 9) / 16}, edge ? s.edge : s.round, prefs.subPos === 'raised' && s.high]} importantForAccessibility="no-hide-descendants">
      {imdb ? <Pic from={[`https://images.metahub.space/background/medium/${imdb}/img`]} width={w} style={StyleSheet.absoluteFill} /> : null}
      <CueText text="This is how subtitles look" sizePx={size} look={look} />
      <CueText text="כך נראות הכתוביות" sizePx={size} look={look} />
    </View>
  );
});

const s = StyleSheet.create({
  sample: {overflow: 'hidden', alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 14, marginTop: 8, marginBottom: 10, experimental_backgroundImage: ramp.still},
  edge: {marginHorizontal: -space.page},
  round: {borderRadius: radius.picture},
  high: {paddingBottom: 50},
});
