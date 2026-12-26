// Help me choose: one title on the whole screen, one honest line that says why, when it would end, and two
// answers: Play, or "Not this", which is also a swipe to the left. The one before comes back with a swipe
// to the right. The planet's edge and the buttons stay where they are; the titles move over them.
import React, {useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {useApp} from '../../AppContext';
import {Choice, choiceFacts, choiceKey, Kind} from '../../choose';
import {useMe} from '../../navSection';
import {canNavigate} from '../../navLock';
import {openPeek} from '../../overlay';
import AuroraHeroArt from '../../specs/AuroraHeroArtNativeComponent';
import AuroraSwipe from '../../specs/AuroraSwipeNativeComponent';
import {warmItem} from '../../prefetch';
import {hereFacts} from '../../title/formats';
import {track} from '../../usage';
import {useChoice} from '../../useChoice';
import {lengthWords} from '../../when';
import {useRouteShown} from '../../useRouteShown';
import {phoneNative} from '../native';
import {goTab, pushPhone, usePNav} from '../nav';
import {playTitle} from '../playTitle';
import Bone from '../ui/Bone';
import Btn from '../ui/Btn';
import {useDockHeight} from '../ui/Dock';
import Empty from '../ui/Empty';
import {Art, Say, Shade, useSideways} from '../ui/Hero';
import Top, {useBarBottom} from '../ui/Top';
import Words from '../ui/Words';
import {useSides} from '../ui/sides';
import {size, space} from '../theme';

const KINDS: {key: Kind; label: string}[] = [
  {key: '', label: 'Anything'},
  {key: 'movie', label: 'A movie'},
  {key: 'show', label: 'A show'},
];

export default function Pick() {
  const {profileId} = useApp();
  const nav = usePNav();
  const kid = !!useMe(profileId)?.kids;
  const beside = useSideways();
  const barBottom = useBarBottom();
  const {left, right} = useSides();
  const dock = useDockHeight();
  const choice = useChoice(profileId);
  const {now, before, ahead, n, state, kind} = choice;
  useRouteShown(!!now || state === 'failed');
  const [send, setSend] = useState('');
  const presses = useRef(0);
  const it = now?.it;
  useEffect(() => {
    if (it) warmItem(it);
  }, [it]);

  const press = (way: 'left' | 'back') => {
    phoneNative.haptic('tick');
    setSend(`${way} ${++presses.current}`);
  };
  const next = () => (ahead ? press('left') : choice.again());
  const away = (way: string) => {
    if (way === 'back') return choice.back();
    track('feat', {f: 'choose_next'});
    choice.again();
  };
  const together = kid ? null : <Btn quiet small icon="people" label="Choose together" uiId="choose.together" onPress={() => pushPhone('GroupPick')} />;

  return (
    <View style={s.root}>
      {state ? (
        <View style={s.middle}>
          {state === 'failed' && !now ? (
            <Empty title="Can't reach Aurora" text="Check your connection, or give it a moment." action={{label: 'Try again', uiId: 'choose.retry', onPress: choice.retry}} />
          ) : (
            <Empty
              title={kind ? `No ${kind === 'show' ? 'show' : 'movie'} to suggest yet` : 'Nothing to suggest yet'}
              text="Watch or rate a few titles, and suggestions follow."
              action={kind ? undefined : {label: 'Go to Home', onPress: () => goTab('home')}}
            />
          )}
        </View>
      ) : (
        <AuroraHeroArt style={s.fill} bend={size.bend}>
          {now ? (
            <AuroraSwipe style={s.fill} card={String(n)} ways={`${ahead ? 'left' : ''} ${before ? 'back' : ''}`} restScale={0.965} restAlpha={0.25} send={send} onAway={e => away(e.nativeEvent.way)}>
              {ahead ? <Title key={`${n + 1} ${choiceKey(ahead.it)}`} role="under" of={ahead} known={choice.known(ahead)} /> : null}
              <Title key={`${n} ${choiceKey(now.it)}`} role="card" of={now} known={choice.known(now)} />
              {before ? <Title key={`${n - 1} ${choiceKey(before.it)}`} role="before" of={before} known={choice.known(before)} /> : null}
            </AuroraSwipe>
          ) : (
            <View style={[s.say, beside && s.sayBeside, beside && {left: space.page + left}]}>
              <Bone w={270} h={84} />
              <Bone w={190} h={22} r={8} />
              <Bone w={230} h={22} r={8} />
            </View>
          )}
          <View style={[s.acts, beside && s.actsBeside, beside && {left: space.page + left, right: space.page + right}]}>
            <Btn
              primary
              wide
              icon="play"
              label="Play"
              uiId="choose.play"
              disabled={!it}
              style={beside ? s.playBeside : s.play}
              onPress={() => {
                track('feat', {f: 'choose_play'});
                playTitle(nav, it!);
              }}
            />
            <Btn wide label="Not this" uiId="choose.again" disabled={!it} onPress={next} />
            <Btn wide label="Details" uiId="choose.open" disabled={!it} onPress={() => canNavigate(nav as never) && nav.push('Detail', {item: it!})} />
            <Btn icon="more" says="More" uiId="choose.more" disabled={!it} onPress={() => openPeek(it!, undefined, {lead: true})} />
            {beside ? together : null}
          </View>
        </AuroraHeroArt>
      )}
      <View style={[s.foot, {paddingBottom: dock}, beside && {height: dock}]}>
        {beside ? null : (
          <>
            {before ? <Btn quiet small icon="back" label="Previous" says={`Back to ${before.it.title}`} uiId="choose.back" onPress={() => press('back')} style={s.back} /> : null}
            {together}
          </>
        )}
      </View>
      <Top bare={beside} />
      <View style={[s.kinds, beside && s.kindsBeside, beside && {right}, {top: barBottom - size.bar + 7}]} pointerEvents="box-none">
        <Words over words={KINDS} value={kind} uiId="choose.kind" onChange={k => choice.setKind(k) && next()} />
      </View>
    </View>
  );
}

const Title = React.memo(function Title({role, of, known}: {role: 'card' | 'under' | 'before'; of: Choice; known: Parameters<typeof choiceFacts>[1]}) {
  const beside = useSideways();
  const {left} = useSides();
  const f = choiceFacts(of.it, known);
  const on = role === 'card';
  return (
    <View nativeID={role} collapsable={false} style={StyleSheet.absoluteFill} accessibilityElementsHidden={!on} importantForAccessibility={on ? 'auto' : 'no-hide-descendants'}>
      <Art item={of.it} bend={0} />
      {beside ? <Shade /> : null}
      <View style={[s.say, beside && s.sayBeside, beside && {left: space.page + left}]}>
        <Say item={of.it} facts={[f.score ? {score: f.score} : null, f.year, f.seasons || (f.long ? lengthWords(f.long) : null), ...hereFacts(of.it)]} small={of.why} story={beside ? null : f.story || (known ? null : '\n')} />
      </View>
    </View>
  );
});

const ROWS = size.button * 2 + 10;
const FOOT = size.bend + 38;
const s = StyleSheet.create({
  root: {flex: 1},
  fill: {flex: 1},
  middle: {flex: 1, justifyContent: 'center'},
  // (between the arrow and as much room at the other side)
  kinds: {position: 'absolute', zIndex: 11, left: 46, right: 46, alignItems: 'center'},
  kindsBeside: {right: 0, alignItems: 'flex-end'},
  say: {position: 'absolute', left: space.page, right: space.page, bottom: FOOT + ROWS + 18, alignItems: 'center', gap: 0},
  sayBeside: {bottom: FOOT + size.button + 8, right: undefined, maxWidth: 440, alignItems: 'flex-start'},
  acts: {position: 'absolute', left: space.page, right: space.page, bottom: FOOT, flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  actsBeside: {bottom: FOOT - 16, flexWrap: 'nowrap'},
  // (a row of its own; not a flexBasis, which keeps the old width when the phone is turned)
  play: {width: '100%'},
  playBeside: {minWidth: 150},
  foot: {flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4, paddingHorizontal: space.page, minHeight: 56},
  back: {flexShrink: 1},
});
