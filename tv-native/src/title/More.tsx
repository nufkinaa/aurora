// What is done with a title, or with one episode, once in a while. Lines that do not apply are not there;
// the order never changes.
import React from 'react';
import {StyleSheet, Text} from 'react-native';
import Line from '../components/Line';
import Sheet, {Group, Say} from '../components/Sheet';
import {api, Stream} from '../api';
import {afterFocusLeaves} from '../focus';
import {WORDS as HH} from '../householdRecs';
import {patchMe, useMe} from '../navSection';
import {closeOverlay, openPanel, openRecommend, openReplace, openTrailer} from '../overlay';
import {replaceOffered} from '../replaceLogic';
import {showToast} from '../toast';
import {track} from '../usage';
import theme from '../theme';
import {airedOf, asCard, copiesOf, Ep, epCode, epName, fileOf, isWatched, LIKED, likedOf, Place, progressOf, SeasonOf} from './data';
import {FAILED, look, useTitle} from './useTitle';
import {openVersions} from './Versions';

/** A title's page, as its panels and shelves use it. */
export type TitlePage = ReturnType<typeof useTitle> & {
  profileId: string;
  place: Place;
  /** The season its episodes show. */
  season: SeasonOf | null;
  /** Plays it, or gets it first. */
  play: (ep: Ep | null, restart?: boolean) => void;
  playFile: (id: string, ep: Ep | null, restart?: boolean) => void;
  /** Straight from those who share it, keeping nothing. */
  stream: (ep: Ep | null, s: Stream, all: Stream[]) => void;
  /** Asks the server for this copy. */
  fetch: (ep: Ep | null, s: Stream) => void;
  /** Somebody recommended it to this person: takes it off their list. */
  notForMe: (() => void) | null;
};
type Lines = (React.ReactElement | false | null | undefined)[];

// This panel gives focus back first, so whatever opens next returns there too.
const then = (go: () => void) => () => {
  closeOverlay();
  afterFocusLeaves(go);
};
const now = (go: () => void) => () => {
  closeOverlay();
  go();
};
const first = (lines: Lines) =>
  (lines.filter(Boolean) as React.ReactElement<{focus?: boolean}>[]).map((l, i) => (i ? l : React.cloneElement(l, {focus: true})));
const canReplace = (page: TitlePage, id: string | undefined) => replaceOffered({libraryId: id, kids: page.kids, torrentsOff: page.torrentsOff});
const seasonName = (n: number) => (n ? `season ${n}` : 'the specials');

export const openMore = (page: TitlePage) => openPanel(<More page={page} />);
function More({page}: {page: TitlePage}) {
  const {t, state, place, season, profileId, canGet, kids} = page;
  const follows = !!useMe(profileId)?.follows?.includes(t.imdbId || '');
  const {ep} = place;
  const file = fileOf(t, ep);
  const seen = !t.isShow && isWatched(t, state, null);
  const copies = copiesOf(t, ep).length;
  const at = ep ? epCode(ep) : null;
  const key = t.imdbId || t.lib?.id || '';
  const liked = likedOf(state?.ratings?.[key] || state?.ratings?.[t.lib?.id || '']);
  const aired = season ? airedOf(season) : [];
  const all = aired.length > 0 && aired.every(e => isWatched(t, state, e));

  const rate = (stars: number) =>
    api.rate(profileId, key, stars).then(
      () => {
        page.readState();
        showToast(likedOf(stars)!.said);
      },
      () => showToast(FAILED),
    );
  const follow = () =>
    api.follow(profileId, t.imdbId!, !follows, t.name).then(
      r => {
        patchMe(profileId, {follows: r.follows || []});
        showToast(follows ? 'No more new episodes by themselves' : 'New episodes come by themselves');
        track('feat', {f: follows ? 'unfollow' : 'follow'});
      },
      e => showToast((e as Error)?.message || FAILED),
    );
  const straight = async () => {
    const found = await look(t, ep);
    if (found.best) page.stream(ep, found.best, found.streams);
    else openVersions(page, ep, true);
  };

  return (
    <Sheet title={t.name} onClose={closeOverlay}>
      {t.story.length > 170 ? <Text style={styles.story}>{t.story}</Text> : null}
      {first([
        t.trailers.length > 0 && (
          <Line key="trailer" icon="film" label="Trailer" uiId="detail.trailer" onPress={then(() => openTrailer(t.trailers, t.name, {imdbId: t.imdbId, type: t.isShow ? 'show' : 'movie', year: t.year}))} />
        ),
        ((canGet && !kids && (!t.isShow || !!ep)) || copies > 1) && (
          <Line key="versions" icon="reel" label="Versions" value={at || (copies > 1 ? String(copies) : null)} uiId="detail.sources" onPress={then(() => openVersions(page, ep))} />
        ),
        !t.isShow && <Line key="seen" icon={seen ? 'close' : 'check'} label={seen ? 'Mark as not watched' : 'Mark as watched'} uiId="detail.watched" onPress={now(() => page.mark([null], !seen))} />,
        aired.length > 0 && (
          <Line
            key="season"
            icon={all ? 'close' : 'check'}
            label={`Mark ${seasonName(season!.number)} as ${all ? 'not watched' : 'watched'}`}
            uiId="detail.season.watched"
            onPress={now(() => page.mark(aired, !all))}
          />
        ),
        place.resume && <Line key="restart" icon="refresh" label="Start from the beginning" uiId="detail.restart" onPress={now(() => page.play(ep, true))} />,
        t.isShow && canGet && <Line key="follow" icon="day" label="Get new episodes by itself" value={follows ? 'On' : 'Off'} uiId="detail.follow" onPress={now(follow)} />,
        !!key && <Line key="recommend" icon="send" label="Recommend to someone" uiId="detail.recommend" onPress={then(() => openRecommend(asCard(t), t.imdbId))} />,
        page.notForMe && <Line key="not" icon="close" label={HH.notForMe} uiId="detail.hh.dismiss" onPress={now(page.notForMe)} />,
        !!file && canReplace(page, file.id) && (
          <Line key="wrong" icon="warning" label="Something wrong with this one?" value={at} uiId="detail.replace" onPress={then(() => openReplace({libraryId: file.id, title: at ? `${t.name}, ${at}` : t.name}))} />
        ),
        !file && canGet && !kids && (!t.isShow || !!ep) && <Line key="stream" icon="play" label="Play without waiting" sub="It may stop now and then" uiId="detail.source.play" onPress={now(straight)} />,
      ])}
      {(place.done || seen) && key ? (
        <>
          <Group>How was it?</Group>
          {LIKED.map(l => (
            <Line key={l.label} label={l.label} on={l === liked} uiId="detail.rate" onPress={now(() => rate(l.stars))} />
          ))}
        </>
      ) : null}
    </Sheet>
  );
}

export const openEpisode = (page: TitlePage, ep: Ep) => openPanel(<EpisodeMenu page={page} ep={ep} />);
function EpisodeMenu({page, ep}: {page: TitlePage; ep: Ep}) {
  const {t, state, season} = page;
  const seen = isWatched(t, state, ep);
  const p = seen ? null : progressOf(t, state, ep);
  const upTo = [...t.seasons.filter(s => s.number > 0 && s.number < ep.season).flatMap(airedOf), ...(season ? airedOf(season).filter(e => e.episode <= ep.episode) : [])];
  const file = ep.local;
  const name = `${t.name}, ${epCode(ep)}`;
  return (
    <Sheet
      onClose={closeOverlay}
      head={
        <Text style={styles.name} numberOfLines={2}>
          {epName(ep)}
        </Text>
      }>
      {ep.story ? <Say faint>{ep.story}</Say> : null}
      {first([
        <Line key="seen" icon={seen ? 'close' : 'check'} label={seen ? 'Mark as not watched' : 'Mark as watched'} uiId="detail.episode.watched" onPress={now(() => page.mark([ep], !seen))} />,
        ep.season > 0 && ep.episode > 1 && (
          <Line key="upto" icon="check" label="Watched up to here" uiId="detail.season.watched" onPress={now(() => page.mark(upTo, true, `Watched up to ${epCode(ep)}`))} />
        ),
        !!p && p.position > 10 && <Line key="restart" icon="refresh" label="Start from the beginning" uiId="detail.restart" onPress={now(() => page.play(ep, true))} />,
        ((page.canGet && !page.kids) || ep.files.length > 1) && (
          <Line key="versions" icon="reel" label="Versions" value={ep.files.length > 1 ? String(ep.files.length) : null} uiId="detail.sources" onPress={then(() => openVersions(page, ep))} />
        ),
        !!file && canReplace(page, file.id) && (
          <Line key="wrong" icon="warning" label="Something wrong with this one?" uiId="detail.episode.replace" onPress={then(() => openReplace({libraryId: file.id, title: name}))} />
        ),
      ])}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  story: {color: theme.colors.textDim, fontSize: theme.fontSize.body, lineHeight: 23, marginBottom: theme.spacing.sm},
  name: {color: theme.colors.text, fontSize: 22, lineHeight: 28, fontWeight: '700'},
});
