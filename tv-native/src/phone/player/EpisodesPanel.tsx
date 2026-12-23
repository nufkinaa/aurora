// The show's episodes over the film, open at the one that plays.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ActivityIndicator, FlatList, Image, StyleSheet, Text, View} from 'react-native';
import {api, Episode, imgSrc, Item, ProfileState} from '../../api';
import type {Session} from '../../playback/session';
import {oneOfEach} from '../../playerRules';
import {colors, radius, type} from '../theme';
import Icon from '../ui/Icon';
import Tap from '../ui/Tap';
import Track from '../ui/Track';
import Words from '../ui/Words';
import {Heads, IN, Said} from './Panel';

const STILL = {w: 124, h: 70};
const ROW = 88;
const SEEN = 0.95;
const SHORT = 12; // more than fit on the tallest phone

const bare = (title?: string | null) => !title || /^Episode \d+$/.test(title);

type RowProps = {e: Episode; name: string; share: number; here: boolean; onPick: (e: Episode, name: string) => void};
const Row = React.memo(function EpisodeRow({e, name, share, here, onPick}: RowProps) {
  const seen = !here && share >= SEEN;
  return (
    <Tap
      flat
      hitSlop={0}
      uiId="player.episodes.pick"
      accessibilityRole="button"
      accessibilityState={{selected: here}}
      accessibilityLabel={`${name}, episode ${e.episode}${here ? ', you are watching this one' : seen ? ', watched' : ''}`}
      onPress={() => onPick(e, name)}
      style={s.row}>
      <View style={s.still}>
        <Image source={imgSrc(`/img/still/${encodeURIComponent(e.id)}`) || undefined} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0} />
        {share > 0.02 && share < SEEN ? (
          <View style={s.at}>
            <Track share={share} />
          </View>
        ) : null}
      </View>
      <View style={s.words}>
        <Text style={type.name} numberOfLines={2}>
          {name}
        </Text>
        <Text style={type.small} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
          {here ? 'You are watching this one' : `Episode ${e.episode}`}
        </Text>
      </View>
      {seen ? <Icon name="check" size={20} color={colors.good} /> : null}
    </Tap>
  );
});

export default function EpisodesPanel({p, foot}: {p: Session; foot: number}) {
  const showId = p.s.item!.showId!;
  const {id, profileId} = p;
  const [show, setShow] = useState<Item | null>(null);
  const [places, setPlaces] = useState<ProfileState['progress']>({});
  const [names, setNames] = useState<Map<string, string | undefined>>(new Map());
  const [failed, setFailed] = useState(false);
  const [season, setSeason] = useState(p.s.item!.season ?? 0);
  useEffect(() => {
    let live = true;
    Promise.all([api.item(showId, profileId), api.state(profileId).catch(() => null)]).then(
      ([one, st]) => {
        if (!live) return;
        setPlaces(st?.progress || {});
        setShow(one);
        if (!one.imdbId || !(one.seasons || []).some(x => x.episodes.some(e => bare(e.title)))) return;
        api
          .discoverMeta('series', one.imdbId)
          .then(m => live && setNames(new Map((m.seasons || []).flatMap(x => x.episodes).map(e => [`${e.season}x${e.episode}`, e.title]))))
          .catch(() => {});
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [showId, profileId]);

  const seasons = useMemo(() => (show?.seasons || []).filter(x => x.episodes.length), [show]);
  const now = seasons.find(x => x.number === season) || seasons[0];
  const pick = useCallback(
    (e: Episode, name: string) => {
      if (e.id === id) return p.close();
      p.goNext({kind: 'library', id: e.id, season: e.season, episode: e.episode, name: bare(name) ? '' : name, label: `S${e.season} E${e.episode}`}, false);
    },
    [p, id],
  );
  const shareOf = (e: Episode) => {
    if (e.id === id) return p.dur ? p.cur / p.dur : 0;
    const at = places?.[e.id];
    return at?.duration ? at.position / at.duration : 0;
  };
  const list = useMemo(() => oneOfEach(now?.episodes || [], [id, ...(show?.chosenVersions || [])]), [now, id, show]);
  const at = Math.max(0, list.findIndex(e => e.id === id));
  // It opens with the one that plays second from the top. A short season is drawn whole first, and then moved:
  // a list that begins further down waits for a scroll to draw what stands before, and one that has no need
  // to scroll waits for ever.
  const start = Math.max(0, at - 1);
  const short = list.length <= SHORT;
  const box = useRef<FlatList<Episode>>(null);
  const moved = useRef<number | undefined>(undefined);
  const move = () => {
    if (!short || moved.current === now?.number) return;
    moved.current = now?.number;
    if (start) box.current?.scrollToOffset({offset: ROW * start, animated: false});
  };

  if (!show)
    return (
      <View style={s.none}>
        <Heads>Episodes</Heads>
        {failed ? <Said>Aurora didn't answer. Try again in a moment</Said> : <ActivityIndicator color={colors.text} style={s.wait} />}
      </View>
    );
  return (
    <>
      <View style={s.head}>
        {seasons.length > 1 ? (
          <Words words={seasons.map(x => ({key: x.number, label: x.number ? `Season ${x.number}` : 'Specials'}))} value={now?.number ?? 0} onChange={setSeason} uiId="player.episodes.season" style={s.seasons} />
        ) : (
          <Heads>{now?.number ? `Season ${now.number}` : 'Episodes'}</Heads>
        )}
      </View>
      <FlatList
        key={now?.number}
        data={list}
        keyExtractor={e => e.id}
        ref={box}
        initialScrollIndex={short ? 0 : start}
        onContentSizeChange={move}
        getItemLayout={(_, i) => ({length: ROW, offset: ROW * i, index: i})}
        initialNumToRender={SHORT}
        windowSize={5}
        nestedScrollEnabled
        style={s.list}
        contentContainerStyle={{paddingHorizontal: 10, paddingBottom: foot}}
        showsVerticalScrollIndicator={false}
        overScrollMode="never"
        renderItem={({item: e}) => <Row e={e} name={(bare(e.title) ? names.get(`${e.season}x${e.episode}`) : e.title) || `Episode ${e.episode}`} share={shareOf(e)} here={e.id === id} onPick={pick} />}
      />
    </>
  );
}

const s = StyleSheet.create({
  none: {paddingHorizontal: 10, paddingTop: 6, minHeight: 200},
  wait: {alignSelf: 'flex-start', marginLeft: IN - 10, marginTop: 14},
  head: {paddingTop: 6, paddingHorizontal: 10},
  seasons: {marginHorizontal: -10, marginLeft: IN - 10 - 18, marginBottom: 4},
  list: {flexGrow: 0, flexShrink: 1},
  row: {height: ROW, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 10, borderRadius: 16, overflow: 'hidden'},
  still: {width: STILL.w, height: STILL.h, borderRadius: radius.picture - 2, overflow: 'hidden', backgroundColor: colors.fillStrong},
  at: {position: 'absolute', left: 0, right: 0, bottom: 0},
  words: {flex: 1, minWidth: 0},
});
