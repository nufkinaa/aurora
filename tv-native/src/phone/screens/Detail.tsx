// A title's page, one for everything: a film or a show, here or not yet. The picture with its name, the
// light as far as you are, one button and five tools; under it the story, the episodes, who is in it and
// what is like it (../title/Body). What it knows and does: ../../title. With no connection it is the page of
// what is on this phone (../title/here), until the server is back.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import type {HeroItem, XrayPerson} from '../../api';
import {shareOf, whenWords} from '../../downloadsPage';
import type {RootStackParamList} from '../../navigation';
import {canNavigate} from '../../navLock';
import {openItem} from '../../openItem';
import {openPeek} from '../../overlay';
import {useAround} from '../../title/around';
import {Ep, epCards, EpCard} from '../../title/data';
import {jobOf} from '../../title/get';
import {usePage} from '../../title/usePage';
import {useArrived} from '../../useArrived';
import {useRouteShown} from '../../useRouteShown';
import {goTab, pushPhone} from '../nav';
import {titleIdOf} from '../offline/hereRules';
import {copyHere} from '../offline/pageRules';
import {idHere} from '../offline/pages';
import {useNoConnection, useSaysSo, useWhy} from '../offline/reach';
import RestTitle from '../offline/RestTitle';
import {Saved, useOffline} from '../offline/store';
import {openPerson} from '../sheets/PersonSheet';
import {colors, radius, size, type} from '../theme';
import Body, {BodyProps} from '../title/Body';
import {useHere} from '../title/here';
import {openEpisode, openSeason, trailer} from '../title/More';
import {FromThem, openFilms, SeriesNote} from '../title/Notes';
import Tools from '../title/Tools';
import {openVersions} from '../title/Versions';
import {useDockSpace} from '../ui/Dock';
import Empty from '../ui/Empty';
import Icon from '../ui/Icon';
import Tap from '../ui/Tap';
import Top, {useBarBottom} from '../ui/Top';

const AGAIN_MS = 5000;
const playHere = (c: Saved, restart?: boolean) => pushPhone('OfflinePlayer', restart ? {id: c.id, restart} : {id: c.id});

export default function Detail({route, navigation}: NativeStackScreenProps<RootStackParamList, 'Detail'>) {
  const live = useIsFocused();
  const list = useRef<FlatList<EpCard>>(null);
  const barBottom = useBarBottom();
  const foot = useDockSpace();
  const toTop = () => list.current?.scrollToOffset({offset: 0, animated: true});
  const {item: card, here: fromHere} = route.params;
  const saved = useOffline();
  const copiesNow = useRef<Saved[]>([]);
  const own = fromHere
    ? {
        has: (ep: Ep | null) => !!copyHere(copiesNow.current, ep),
        play: (ep: Ep | null, restart?: boolean) => playHere(copyHere(copiesNow.current, ep)!, restart),
      }
    : undefined;
  const {page, setSeason, from, listed, list: setList, line, stands, waiting, act} = usePage(route.params, navigation, live, {versions: openVersions, onWait: toTop, brief: true, own});
  const {t, state, jobs, admin, gone, cut, ready, whole, season, place, canGet, retry} = page;
  const around = useAround(t, useArrived() && ready, page.profileId, live && !cut);
  const now = useRef(page);
  now.current = page;

  // ---- what is on this phone of it ------------------------------------------------------------------------------
  const versions = t.lib?.versions;
  const id = useMemo(() => {
    const ids = [card.id, card.inLibrary, t.lib?.id, ...(versions || []).map(v => v.id)];
    return ids.find(x => !!x && saved.some(c => titleIdOf(c) === x)) || idHere(page.profileId, t.imdbId);
  }, [card, t.lib?.id, versions, t.imdbId, saved, page.profileId]);
  const copies = useMemo(() => (id ? saved.filter(c => titleIdOf(c) === id) : []), [saved, id]);
  copiesNow.current = copies;

  // ---- no connection --------------------------------------------------------------------------------------------
  const away = useNoConnection();
  const why = useWhy(cut);
  const seen = useRef(false);
  if (ready && !cut && !gone) seen.current = true;
  const missing = gone?.why === 'missing' || (!!fromHere && ready && !cut && !gone && !t.lib);
  const lost = missing || gone?.why === 'failed' || away || (cut && !seen.current);
  // (it goes on as it is while everything is asked again)
  const was = useRef(fromHere === 'still');
  const alone = copies.length > 0 && gone?.why !== 'closed' && (lost || (was.current && !ready));
  was.current = alone;
  const rested = useRef(false);
  const rests = !copies.length && !t.lib && !seen.current && (away || cut || (rested.current && !ready && !gone));
  rested.current = rests;
  const again = cut || (alone && gone?.why === 'failed');
  useEffect(() => {
    if (!again || !live) return;
    const soon = setTimeout(retry, AGAIN_MS);
    return () => clearTimeout(soon);
  }, [again, live, retry]);
  useSaysSo(alone && live);
  useRouteShown(ready || !!gone || alone);

  const [picked, setPicked] = useState<number | null>(null);
  const pick = useCallback(
    (n: number) => {
      setPicked(n);
      setSeason(n);
    },
    [setSeason],
  );
  const here = useHere({on: alone, who: page.profileId, copies, item: card, why: missing && !away ? 'gone' : why || (gone && 'server'), kids: page.kids, play: playHere, picked, onSeason: pick, foot});
  // the last copy was taken off: there is no page any more
  const last = useRef<BodyProps | null>(null);
  const over = !!last.current && !copies.length && lost;
  if (!over) last.current = alone ? here : null;
  useEffect(() => {
    if (over && live && navigation.canGoBack()) navigation.goBack();
  }, [over, live, navigation]);

  // ---- the episodes ------------------------------------------------------------------------------------------------
  const cards = useMemo(() => {
    const coming = (ep: Ep) => {
      const j = jobOf(t, jobs, ep);
      return j && {words: whenWords(j, admin), share: shareOf(j) || 0};
    };
    return season ? epCards(t, state, season, coming, canGet) : [];
  }, [t, state, season, jobs, admin, canGet]);
  const play = useCallback((ep: Ep) => now.current.play(ep), []);
  const menu = useCallback((ep: Ep) => openEpisode(now.current, ep), []);

  // ---- where a press leads -----------------------------------------------------------------------------------------
  const openTitle = useCallback((i: HeroItem) => openItem(navigation as never, i), [navigation]);
  const openMenu = useCallback((i: HeroItem) => openPeek(i), []);
  const person = useCallback((who: XrayPerson) => openPerson(who, {of: t.imdbId, type: t.isShow ? 'series' : 'movie'}), [t.imdbId, t.isShow]);
  const {series} = around;
  const openSeries = () => {
    if (!series!.id) return openFilms(series!, t.imdbId, openTitle);
    if (canNavigate(navigation as never)) navigation.push('Franchise', {id: series!.id, name: series!.name});
  };

  const local = alone ? here : over ? last.current : null;
  if (local || !(alone || rests || gone))
    return (
      <View style={s.root}>
        <Body
          listRef={list}
          {...(local || {
            t,
            state,
            place,
            season,
            cards,
            waits: !t.story && !whole,
            act,
            waiting,
            line,
            stands,
            onCopy: !t.isShow && ((canGet && !page.kids) || (versions?.length || 0) > 1) ? () => openVersions(page, null) : undefined,
            tools: <Tools page={page} listed={listed} onList={() => setList(!listed, true)} />,
            notes: (
              <>
                {from.length && page.notForMe ? <FromThem from={from} onHide={page.notForMe} /> : null}
                {series ? <SeriesNote series={series} onPress={openSeries} /> : null}
              </>
            ),
            onSeason: pick,
            onSeasonMenu: () => openSeason(page, season!),
            onPlay: play,
            onEpisode: menu,
            people: around.people,
            onPerson: person,
            similar: {items: around.similar, open: openTitle, menu: openMenu},
            right: !waiting && !place.begun && ready && t.trailers.length > 0 ? <Trailer onPress={() => trailer(page)} /> : null,
            foot,
          })}
        />
      </View>
    );
  const home = {label: 'Go to Home', onPress: () => goTab('home')};
  return (
    <View style={s.root}>
      {alone ? null : rests ? (
        <RestTitle title={t.name || 'This title'} cover={t.poster} onRetry={retry} />
      ) : (
        <Empty
          {...(gone!.why === 'closed'
            ? {title: page.kids ? 'This one is for grown-ups' : 'Not for this profile', text: gone!.message, action: home}
            : gone!.why === 'missing'
            ? {title: "It isn't here any more", text: 'Somebody took it off the server, or the address is wrong.', action: home}
            : {title: "This one didn't open", text: 'Try again in a minute.', action: {label: 'Try again', uiId: 'detail.sources.retry', onPress: retry}})}
          style={{paddingTop: barBottom}}
        />
      )}
      <Top />
    </View>
  );
}

/** In the bar, at its end, as on the website: over the picture it lay on somebody's face. */
const Trailer = ({onPress}: {onPress: () => void}) => (
  <Tap uiId="detail.trailer" accessibilityRole="button" accessibilityLabel="Trailer" onPress={onPress} style={s.trailer}>
    <Icon name="play" size={16} color={colors.text} />
    <Text style={type.buttonSmall} numberOfLines={1}>
      Trailer
    </Text>
  </Tap>
);

const s = StyleSheet.create({
  root: {flex: 1},
  trailer: {minHeight: size.tap, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, marginRight: -12, borderRadius: radius.button},
});
