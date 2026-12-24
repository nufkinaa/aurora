// Answering with the remote: one poster at a time holds the focus, and the arrow is the answer. RIGHT (or OK)
// is yes, LEFT no, DOWN maybe; UP leads to the buttons above. Mount it with a key per round.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, Image, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import Btn from './Btn';
import Focusable from './Focusable';
import Icon from './Icon';
import {Clock, Seats} from './Room';
import {artSrc} from '../api';
import {artNow} from '../artPrefetch';
import {noteOwnFocusMove, pressMovedFocus, useFocusFallback, useTVKeys} from '../focus';
import {addedLine, GroupCard, GroupSession, GroupVerdict, seenLine, unanswered} from '../groupPick';
import {cardFacts, verdictForKey} from '../groupPickTv';
import {ltr} from '../householdRecs';
import {EASE_IN, tween, useCalm, useValue} from '../play/anim';
import {uiHit} from '../telemetry'; // [analytics]
import theme from '../theme';
import {showToast} from '../toast';

const {colors, motion, radius, spacing} = theme;
const W = 240;
const H = 360;
const FLY_MS = 340;

const Poster = ({c}: {c: GroupCard}) => {
  const src = artSrc(c.poster, W).src;
  return (
    <>
      <Text style={styles.missing} numberOfLines={4}>
        {c.title}
      </Text>
      {src ? <Image source={src} style={styles.image} fadeDuration={0} /> : null}
    </>
  );
};

// What an arrow says, lit for a moment when it was said.
const Say = ({word, at, lit}: {word: string; at: 'left' | 'right' | 'down'; lit: Animated.Value}) => {
  const arrow = (ink: string) => (
    <View style={{transform: [{rotate: at === 'left' ? '180deg' : at === 'down' ? '90deg' : '0deg'}]}}>
      <Icon name="arrow" size={22} color={ink} />
    </View>
  );
  const of = (ink: string) => (
    <View style={[styles.say, at === 'left' && styles.sayLeft]}>
      <Text style={[styles.sayWord, {color: ink}]}>{word}</Text>
      {arrow(ink)}
    </View>
  );
  return (
    <View>
      {of(colors.textDim)}
      <Animated.View style={[StyleSheet.absoluteFill, {opacity: lit}]}>{of(colors.white)}</Animated.View>
    </View>
  );
};

export default function VoteDeck({s, receivedAt, canUndo, quiet, onVote, onUndo, onAdd, onFlying}: {
  s: GroupSession;
  receivedAt: () => number;
  canUndo: boolean;
  // A panel is open over the page: nothing here takes the focus.
  quiet: boolean;
  onVote: (card: GroupCard, verdict: GroupVerdict) => void;
  onUndo: () => boolean;
  onAdd: () => void;
  // The answered card is on its way out: the page stays until it has left.
  onFlying: (on: boolean) => void;
}) {
  const calm = useCalm();
  const open = unanswered(s);
  const [card, next] = open;
  const left = open.length;
  const cardRef = useRef<{requestTVFocus?: () => void} | null>(null);
  useFocusFallback(cardRef as never);
  const held = useRef(false);
  // (the posters after the next one, before an answer brings them up)
  useEffect(() => {
    artNow(open.slice(2, 5).map(c => artSrc(c.poster, W).src));
  }, [card?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  const out = useValue(0); // the answered card, thrown
  const up = useValue(1); // the next one, coming up
  const lit = {yes: useValue(0), no: useValue(0), maybe: useValue(0)};
  const litNow = useRef(lit).current;
  const [thrown, setThrown] = useState<{card: GroupCard; verdict: GroupVerdict} | null>(null);
  const answer = useCallback(
    (c: GroupCard, verdict: GroupVerdict) => {
      uiHit(verdict === 'yes' ? 'group.yes' : verdict === 'no' ? 'group.no' : 'group.maybe'); // [analytics]
      setThrown({card: c, verdict});
      onFlying(true);
      onVote(c, verdict);
      const word = litNow[verdict];
      word.setValue(1);
      tween(word, 0, 600, {easing: EASE_IN}).start();
      up.setValue(calm ? 1 : 0);
      if (!calm) tween(up, 1, motion.med).start();
      out.setValue(0);
      tween(out, 1, calm ? motion.fast : FLY_MS).start(({finished}) => {
        if (!finished) return; // (the next answer is already on its way)
        setThrown(null);
        onFlying(false);
      });
    },
    [calm, litNow, onFlying, onVote, out, up],
  );
  useEffect(() => () => onFlying(false), [onFlying]);
  // (the server's plain word about these cards, once)
  const word = useRef(s.notice).current;
  useEffect(() => {
    if (word) showToast(word);
  }, [word]);
  const now = useRef({card, answer});
  now.current = {card, answer};
  useTVKeys(
    useCallback((evt: {eventType: string; eventKeyAction?: number | string}) => {
      // (the release of the press that carried focus here is no answer)
      if (!held.current || !now.current.card || pressMovedFocus()) return;
      // (an arrow held for a moment comes as "longRight", while it is down and again as it goes up: once counts)
      const t = evt.eventType;
      if (/^long/.test(t) && Number(evt.eventKeyAction) !== 0) return;
      const verdict = verdictForKey(t.replace(/^long/, '').toLowerCase());
      if (verdict) now.current.answer(now.current.card, verdict);
    }, []),
  );
  const undo = () => {
    if (!onUndo()) return;
    setThrown(null);
    onFlying(false);
    noteOwnFocusMove();
    cardRef.current?.requestTVFocus?.();
  };

  const about = card || thrown?.card;
  const note = about ? ltr([addedLine(about.addedBy), seenLine(about.seenBy)].filter(Boolean).join('. ')) || about.line : '';
  const to = {x: thrown?.verdict === 'yes' ? 300 : thrown?.verdict === 'no' ? -300 : 0, y: thrown?.verdict === 'maybe' ? 220 : 0};
  const move = (v: number) => out.interpolate({inputRange: [0, 1], outputRange: [0, calm ? 0 : v]});
  return (
    <View style={styles.deck}>
      <View style={styles.top}>
        <Clock s={s} receivedAt={receivedAt} style={styles.time} />
        <Seats s={s} small centre />
        <TVFocusGuideView autoFocus style={styles.tools}>
          {canUndo ? <Btn small uiId="group.undo" label="Undo" onPress={undo} /> : null}
          <Btn small uiId="group.add" icon="plus" label="Add a title" onPress={onAdd} />
        </TVFocusGuideView>
      </View>
      <View style={styles.middle}>
        <View style={[styles.side, styles.sideLeft]}>
          <Say word="No" at="left" lit={lit.no} />
        </View>
        <View style={styles.place}>
          {next ? (
            <View style={[styles.poster, styles.under]}>
              <Poster c={next} />
            </View>
          ) : null}
          <TVFocusGuideView trapFocusLeft trapFocusRight trapFocusDown>
            <Animated.View style={{opacity: up.interpolate({inputRange: [0, 1], outputRange: [0.55, 1]}), transform: [{scale: up.interpolate({inputRange: [0, 1], outputRange: [0.94, 1]})}]}}>
              <Focusable
                ref={cardRef as never}
                noScale
                hasTVPreferredFocus={!quiet}
                accessibilityLabel={about ? `${about.title}. Right is yes, left is no, down is maybe` : 'Done'}
                onFocusChange={f => {
                  held.current = f;
                }}
                onPress={() => card && answer(card, 'yes')}
                style={[styles.poster, !card && styles.none]}>
                {card ? <Poster c={card} /> : null}
              </Focusable>
            </Animated.View>
          </TVFocusGuideView>
          {thrown ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.poster,
                styles.thrown,
                {opacity: out.interpolate({inputRange: [0, 0.55, 1], outputRange: [1, 1, 0]})},
                {transform: [{translateX: move(to.x)}, {translateY: move(to.y)}, {rotate: out.interpolate({inputRange: [0, 1], outputRange: ['0deg', calm ? '0deg' : `${to.x / 40}deg`]})}]},
              ]}>
              <Poster c={thrown.card} />
            </Animated.View>
          ) : null}
        </View>
        <View style={styles.side}>
          <Say word="Yes" at="right" lit={lit.yes} />
        </View>
      </View>
      <Text style={styles.title} numberOfLines={1}>
        {about?.title}
      </Text>
      <Text style={styles.facts} numberOfLines={1}>
        {about ? [cardFacts(about), about.lib && 'Ready to play'].filter(Boolean).join(', ') : ''}
      </Text>
      <Text style={styles.facts} numberOfLines={1}>
        {note}
      </Text>
      <View style={styles.foot}>
        <Say word="Maybe" at="down" lit={lit.maybe} />
        <Text style={styles.count}>{left ? `${s.deck.length - left + 1} of ${s.deck.length}` : ''}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  deck: {flex: 1, alignItems: 'center', paddingTop: spacing.pageY, paddingHorizontal: spacing.pageX},
  top: {alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', height: 42},
  time: {width: 250},
  tools: {width: 250, flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginLeft: 'auto'},
  middle: {flexDirection: 'row', alignItems: 'center', marginTop: 12},
  side: {width: 190, paddingLeft: 38, alignItems: 'flex-start'},
  sideLeft: {paddingLeft: 0, paddingRight: 38, alignItems: 'flex-end'},
  say: {flexDirection: 'row', alignItems: 'center', gap: 6},
  sayLeft: {flexDirection: 'row-reverse'},
  sayWord: {fontSize: 22, lineHeight: 29, fontWeight: '700', letterSpacing: -0.3},
  place: {width: W, height: H},
  poster: {width: W, height: H, borderWidth: 0, borderRadius: radius.l, justifyContent: 'center', backgroundColor: colors.picture},
  under: {position: 'absolute', transform: [{scale: 0.94}]},
  thrown: {position: 'absolute'},
  none: {opacity: 0},
  image: {position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, borderRadius: radius.l},
  missing: {color: colors.textDim, fontSize: 20, lineHeight: 26, fontWeight: '700', textAlign: 'center', padding: 20},
  title: {color: colors.text, fontSize: 21, lineHeight: 27, fontWeight: '700', letterSpacing: -0.3, marginTop: 12, maxWidth: 700},
  facts: {color: colors.textDim, fontSize: 15, lineHeight: 20, maxWidth: 700, textAlign: 'center'},
  foot: {alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', height: 32, marginTop: 8},
  count: {position: 'absolute', right: 0, color: colors.textDim, fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums']},
});
