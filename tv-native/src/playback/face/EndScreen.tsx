// The picture has ended: how it was, who would like it, and what to watch now.
import React, {useEffect, useRef, useState} from 'react';
import {Image, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import type {HeroItem} from '../../api';
import Focusable from '../../components/Focusable';
import {useFocusFallback} from '../../focus';
import {canNavigate} from '../../navLock';
import theme, {cardAura, useTvMetrics} from '../../theme';
import {posterOf} from '../parts/end';
import type {Session} from '../session';
import {HowAnswers, PeopleAnswers} from './cards';
import {Answer, Hearing, useHeard} from './Foot';
import {CountLight} from './Light';
import {LINE} from './place';
import {News} from './over';
import {Art} from './Stage';

const {colors, fontSize, spacing} = theme;
const NOTHING_AFTER_MS = 2500;

const Poster = ({it}: {it: {poster?: string | null; cover?: string | null}}) => {
  const src = posterOf(it);
  return <View style={styles.poster}>{src ? <Image source={src} style={styles.fill} resizeMode="cover" fadeDuration={0} /> : null}</View>;
};

const Alike = ({p, it, first}: {p: Session; it: HeroItem; first?: React.Ref<unknown>}) => {
  const open = () => canNavigate(p.navigation) && p.navigation.replace('Detail', {item: it});
  return (
    <View style={styles.title3}>
      <Focusable light shadow={cardAura.shadow} ref={first as never} uiId="player.end.like" hasTVPreferredFocus={!!first} accessibilityLabel={it.title} onPress={useHeard()(open)} style={styles.posterRing}>
        <Poster it={it} />
      </Focusable>
      <Text style={styles.name} numberOfLines={1}>
        {it.title}
      </Text>
    </View>
  );
};

export default function EndScreen({p}: {p: Session}) {
  const {how, series, alike, note} = p.s;
  const {width} = useTvMetrics();
  // one button of each part takes the focus when the part above it has been answered and is gone
  const main = useRef(null);
  useFocusFallback(main);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), NOTHING_AFTER_MS);
    return () => clearTimeout(t);
  }, []);
  const [counts, setCounts] = useState<number | null>(null);
  const seconds = series?.countdown ?? null;
  useEffect(() => setCounts(c => (seconds == null ? null : c ?? seconds)), [seconds]);
  const plays = series?.plan.primary === 'play';
  const empty = !how && !series && !alike.length;
  return (
    <View style={[styles.fill, styles.screen]}>
      <Art p={p} />
      <Hearing>
        <TVFocusGuideView autoFocus trapFocusUp trapFocusDown trapFocusLeft trapFocusRight style={styles.in}>
          {how ? (
            // (the second question is deaf for a moment of its own: "Loved it" pressed twice told somebody)
            <Hearing key={how}>
              <View>
                <Text style={styles.ask}>{how === 'ask' ? 'How was it?' : 'Who would like it?'}</Text>
                <TVFocusGuideView autoFocus style={styles.answers}>
                  {how === 'ask' ? <HowAnswers p={p} first={main} /> : <PeopleAnswers p={p} first={main} />}
                </TVFocusGuideView>
              </View>
            </Hearing>
          ) : null}
          {series ? (
            <View style={styles.next}>
              <Poster it={series.next.entry} />
              <View style={styles.words}>
                <Text style={styles.small}>{`${series.next.position} of ${series.next.total} in the series`}</Text>
                <Text style={styles.ask} numberOfLines={2}>
                  {series.next.entry.title}
                </Text>
                <TVFocusGuideView autoFocus style={styles.answers}>
                  <Answer
                    first={how ? undefined : main}
                    primary
                    uiId={plays ? 'player.franchise.play' : 'player.franchise.open'}
                    label={!plays ? 'Open it' : seconds != null ? `Play (${Math.max(0, seconds)})` : 'Play'}
                    onPress={() => p.goSeries(false)}
                  />
                  <Answer uiId="player.franchise.dismiss" label="Not now" onPress={p.leave} />
                </TVFocusGuideView>
              </View>
            </View>
          ) : alike.length ? (
            <View>
              <Text style={styles.more}>More like it</Text>
              <TVFocusGuideView autoFocus style={styles.three}>
                {alike.map((it, i) => (
                  <Alike key={it.id || it.imdbId || i} p={p} it={it} first={how || i ? undefined : main} />
                ))}
              </TVFocusGuideView>
            </View>
          ) : null}
          {p.comes ? <Text style={styles.small}>{p.comes}</Text> : null}
          {empty && (late || p.comes) ? (
            <View style={styles.none}>
              {p.comes ? null : <Text style={styles.ask}>The end</Text>}
              <Answer first={main} label="Done" onPress={p.leave} />
            </View>
          ) : null}
        </TVFocusGuideView>
      </Hearing>
      {/* (one that brings a button is not for this screen: the remote could not reach it) */}
      {note && !note.act ? <News key={note.n} p={p} bar={false} text={note.text} /> : null}
      {counts != null ? (
        <View style={styles.light}>
          <CountLight seconds={counts} width={width - 2 * spacing.pageX} height={LINE} hold={how === 'people'} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {position: 'absolute', top: 0, left: 0, right: 0, bottom: 0},
  screen: {backgroundColor: colors.black},
  in: {flex: 1, justifyContent: 'center', gap: 34, paddingHorizontal: spacing.pageX, paddingVertical: spacing.pageY + 8},
  ask: {color: colors.text, fontSize: fontSize.title, lineHeight: 34, fontWeight: '700', letterSpacing: -0.5},
  answers: {flexDirection: 'row', alignItems: 'flex-start', gap: 10, marginTop: 14},
  next: {flexDirection: 'row', alignItems: 'center', gap: 22},
  words: {flex: 1},
  small: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, fontWeight: '500'},
  more: {color: colors.text, fontSize: fontSize.row, lineHeight: 26, fontWeight: '700', marginBottom: 12},
  three: {flexDirection: 'row', gap: 16},
  title3: {width: 120},
  posterRing: {borderWidth: 0, borderRadius: 12},
  poster: {width: 120, height: 180, borderRadius: 12, overflow: 'hidden', backgroundColor: colors.picture},
  name: {color: colors.text, fontSize: fontSize.small, lineHeight: 19, fontWeight: '600', marginTop: 14},
  none: {alignItems: 'flex-start', gap: 14},
  light: {position: 'absolute', left: spacing.pageX, bottom: spacing.pageY + 8},
});
