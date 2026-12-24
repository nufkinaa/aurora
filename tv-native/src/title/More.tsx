// What is done with a title, or with one episode, once in a while. Lines that do not apply are not there;
// the order never changes.
import React from 'react';
import {StyleSheet, Text} from 'react-native';
import Line from '../components/Line';
import Sheet, {Group, Say} from '../components/Sheet';
import {afterFocusLeaves} from '../focus';
import {WORDS as HH} from '../householdRecs';
import {closeOverlay, openPanel, openRecommend, openReplace, openTrailer} from '../overlay';
import {replaceOffered} from '../replaceLogic';
import {showToast} from '../toast';
import theme from '../theme';
import {airedOf, asCard, copiesOf, Ep, epCode, epName, fileOf, isWatched, LIKED, progressOf, upTo} from './data';
import type {TitlePage} from './usePage';
import {openVersions} from './Versions';

type Lines = (React.ReactElement | false | null | undefined)[];
// The two lines of it on the page hold 135 letters or more: a longer one is told here to its end.
const STORY_FITS = 130;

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
  const {t, state, place, season, canGet, kids, liked, rate} = page;
  const {ep} = place;
  const file = fileOf(t, ep);
  const seen = !t.isShow && isWatched(t, state, null);
  const copies = copiesOf(t, ep).length;
  const at = ep ? epCode(ep) : null;
  const aired = season ? airedOf(season) : [];
  const all = aired.length > 0 && aired.every(e => isWatched(t, state, e));
  // (an episode that is not out yet has no copies anywhere)
  const canAsk = canGet && !kids && (!t.isShow || t.seasons.some(s => airedOf(s).includes(ep!)));

  return (
    <Sheet title={t.name} onClose={closeOverlay}>
      {t.story.length > STORY_FITS ? <Text style={styles.story}>{t.story}</Text> : null}
      {first([
        t.trailers.length > 0 && (
          <Line key="trailer" icon="film" label="Trailer" uiId="detail.trailer" onPress={then(() => openTrailer(t.trailers, t.name, {imdbId: t.imdbId, type: t.isShow ? 'show' : 'movie', year: t.year}))} />
        ),
        (canAsk || copies > 1) && (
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
        !!rate && <Line key="recommend" icon="send" label="Share" uiId="detail.recommend" onPress={then(() => openRecommend(asCard(t), t.imdbId))} />,
        page.notForMe && <Line key="not" icon="close" label={HH.notForMe} uiId="detail.hh.dismiss" onPress={now(page.notForMe)} />,
        !!file && canReplace(page, file.id) && (
          <Line key="wrong" icon="warning" label={`Something wrong with ${at || 'this one'}?`} uiId="detail.replace" onPress={then(() => openReplace({libraryId: file.id, title: at ? `${t.name}, ${at}` : t.name}))} />
        ),
        !file && canAsk && <Line key="stream" icon="play" label="Play without waiting" sub="It may stop now and then" uiId="detail.source.play" onPress={now(() => page.straight(ep))} />,
      ])}
      {(place.done || seen) && rate ? (
        <>
          <Group>How was it?</Group>
          {LIKED.map(l => (
            // (the one that was said takes itself back)
            <Line key={l.label} label={l.label} on={l === liked} uiId="detail.rate" onPress={now(() => rate(l === liked ? 0 : l.stars).then(ok => ok && l !== liked && showToast(l.said)))} />
          ))}
        </>
      ) : null}
    </Sheet>
  );
}

export const openEpisode = (page: TitlePage, ep: Ep) => openPanel(<EpisodeMenu page={page} ep={ep} />);
function EpisodeMenu({page, ep}: {page: TitlePage; ep: Ep}) {
  const {t, state} = page;
  const seen = isWatched(t, state, ep);
  const p = seen ? null : progressOf(t, state, ep);
  const file = ep.local;
  const before = ep.season > 0 && ep.episode > 1 ? upTo(t, ep) : [];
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
        before.some(e => !isWatched(t, state, e)) && (
          <Line key="upto" icon="check" label="Watched up to here" uiId="detail.season.watched" onPress={now(() => page.mark(before, true, `Watched up to ${epCode(ep)}`))} />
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
  story: {color: theme.colors.textDim, fontSize: theme.fontSize.body, lineHeight: 23, marginBottom: theme.spacing.md},
  name: {color: theme.colors.text, fontSize: 22, lineHeight: 28, fontWeight: '700'},
});
