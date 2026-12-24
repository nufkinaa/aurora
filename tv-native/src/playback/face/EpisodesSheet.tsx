// The show's episodes beside the film, open at the one that plays.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, FlatList, Image, StyleSheet, Text, View} from 'react-native';
import {api, Episode, imgSrc, Item, ProfileState} from '../../api';
import Focusable from '../../components/Focusable';
import Icon from '../../components/Icon';
import Line from '../../components/Line';
import Sheet, {LIST_FADE, Say, sheetStyles} from '../../components/Sheet';
import Words from '../../components/Words';
import {oneOfEach} from '../../playerRules';
import theme from '../../theme';
import {nameOf} from '../parts/label';
import {stillOf} from '../parts/next';
import type {Session} from '../session';
import {Light} from './Light';

const {colors, fontSize} = theme;
const STILL = {w: 112, h: 63};
const ROW = 80;
const SEEN = 0.95;
const SHORT = 8; // more than the screen holds

const bare = (title?: string | null) => !title || /^Episode \d+$/.test(title);

const Row = React.memo(function EpisodeRow({e, name, share, here, focus, onRest, onPick}: {e: Episode; name: string; share: number; here: boolean; focus: boolean; onRest: Session['restsOn']; onPick: (e: Episode) => void}) {
  const seen = !here && share >= SEEN;
  return (
    <View style={styles.row}>
      <Focusable
        noScale
        uiId="player.episodes.pick"
        hasTVPreferredFocus={focus}
        accessibilityLabel={`${name}, episode ${e.episode}${here ? ', you are watching this one' : seen ? ', watched' : ''}`}
        onFocusChange={on => {
          if (!here) onRest(e.id, on);
        }}
        onPress={() => onPick(e)}
        style={styles.press}
        invert={ink => (
          <>
            <View style={styles.words}>
              <Text style={[styles.name, {color: ink}]} numberOfLines={1}>
                {name}
              </Text>
              <Text style={[styles.small, {color: ink === colors.bg ? '#4b4960' : colors.textDim}]} numberOfLines={1}>
                {here ? 'You are watching this one' : `Episode ${e.episode}`}
              </Text>
            </View>
            {seen ? <Icon name="check" size={18} color={ink === colors.bg ? '#0a7a4b' : colors.good} /> : null}
          </>
        )}
      />
      <View style={styles.still} pointerEvents="none">
        <Image source={imgSrc(stillOf(e.id)) || undefined} style={styles.picture} resizeMode="cover" fadeDuration={0} />
        {share > 0.02 && share < SEEN ? (
          <View style={styles.at}>
            <Light share={share} width={STILL.w - 12} height={4} />
          </View>
        ) : null}
      </View>
    </View>
  );
});

export default function EpisodesSheet({p}: {p: Session}) {
  const showId = p.s.item!.showId!;
  const {id, profileId} = p;
  // (drawn from what is known on this device: the places are asked for again beside it)
  const [show, setShow] = useState<Item | null>(() => api.itemThere(showId, profileId) || null);
  const [places, setPlaces] = useState<ProfileState['progress']>(() => api.stateKept(profileId)?.progress || {});
  const [names, setNames] = useState<Map<string, string | undefined>>(new Map());
  const [failed, setFailed] = useState(false);
  const [season, setSeason] = useState(p.s.item!.season ?? 0);
  const [moved, setMoved] = useState(false); // to another season: the focus stays on its word
  useEffect(() => {
    let live = true;
    api.state(profileId).then(
      st => live && setPlaces(st.progress || {}),
      () => {},
    );
    Promise.resolve(api.itemThere(showId, profileId) || api.item(showId, profileId)).then(
      one => {
        if (!live) return;
        setShow(one);
        if (!one.imdbId || !(one.seasons || []).some(s => s.episodes.some(e => bare(e.title)))) return;
        api
          .discoverMeta('series', one.imdbId)
          .then(m => live && setNames(new Map((m.seasons || []).flatMap(s => s.episodes).map(e => [`${e.season}x${e.episode}`, e.title]))))
          .catch(() => {});
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [showId, profileId]);

  const seasons = useMemo(() => (show?.seasons || []).filter(s => s.episodes.length), [show]);
  const now = seasons.find(s => s.number === season) || seasons[0];
  const pick = useCallback(
    (e: Episode) => {
      if (e.id === id) return p.close();
      p.goNext({kind: 'library', id: e.id, season: e.season, episode: e.episode, name: bare(e.title) ? '' : e.title!, label: `S${e.season} E${e.episode}`}, false);
    },
    [p, id],
  );
  const shareOf = (e: Episode) => {
    if (e.id === id) return p.dur ? p.cur / p.dur : 0;
    const at = places?.[e.id];
    // (left in its credits it is watched, as on its page and on Home: the server says so)
    if (at?.finished) return 1;
    return at?.duration ? at.position / at.duration : 0;
  };
  const list = useMemo(() => oneOfEach(now?.episodes || [], [id, ...(show?.chosenVersions || [])]), [now, show, id]);
  const at = Math.max(0, list.findIndex(e => e.id === id));

  return (
    <Sheet overFilm own width={400} title={nameOf(p)} onClose={p.close}>
      {!show ? (
        <View style={sheetStyles.body}>
          {failed ? <Say>Aurora didn't answer. Try again in a moment</Say> : <ActivityIndicator color={colors.text} style={styles.wait} />}
          <Line label={failed ? 'Close' : 'One moment'} focus off={!failed} onPress={p.close} />
        </View>
      ) : (
        <>
          {seasons.length > 1 ? (
            <Words
              words={seasons.map(s => ({id: String(s.number), label: s.number ? `Season ${s.number}` : 'Specials'}))}
              on={String(now?.number)}
              onPick={n => {
                setMoved(true);
                setSeason(Number(n));
              }}
              edgeLeft={false}
              inset={13}
              uiId="player.episodes.season"
            />
          ) : null}
          <FlatList
            key={now?.number}
            data={list}
            keyExtractor={e => e.id}
            // (a list that has no need to scroll would wait for ever for what stands before its first row)
            initialScrollIndex={list.length > SHORT ? Math.max(0, at - 1) : 0}
            getItemLayout={(_, i) => ({length: ROW, offset: LIST_FADE.start + ROW * i, index: i})}
            initialNumToRender={SHORT}
            windowSize={5}
            style={styles.list}
            contentContainerStyle={styles.listIn}
            showsVerticalScrollIndicator={false}
            fadingEdgeLength={LIST_FADE}
            renderItem={({item: e, index}) => (
              <Row
                e={e}
                name={(bare(e.title) ? names.get(`${e.season}x${e.episode}`) : e.title) || `Episode ${e.episode}`}
                share={shareOf(e)}
                here={e.id === id}
                focus={!moved && index === at}
                onRest={p.restsOn}
                onPick={pick}
              />
            )}
          />
        </>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  wait: {alignSelf: 'flex-start', marginVertical: 14},
  list: {flexGrow: 0, flexShrink: 1},
  listIn: {paddingHorizontal: 13, paddingTop: LIST_FADE.start, paddingBottom: LIST_FADE.end},
  row: {height: ROW, justifyContent: 'center'},
  press: {marginHorizontal: -8, height: ROW - 4, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 5 + STILL.w + 14, paddingRight: 10, borderRadius: 14},
  words: {flex: 1, minWidth: 0},
  name: {fontSize: 17, lineHeight: 23, fontWeight: '600'},
  small: {fontSize: fontSize.small, lineHeight: 19, fontWeight: '500'},
  still: {position: 'absolute', left: 0, top: (ROW - STILL.h) / 2, width: STILL.w, height: STILL.h, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.picture},
  picture: {width: STILL.w, height: STILL.h},
  at: {position: 'absolute', left: 6, bottom: 6},
});
