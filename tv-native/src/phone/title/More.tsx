// The menus of a title's page: More, a season, an episode, what one thought of it. Lines that do not apply
// are not there; the order never changes.
import React from 'react';
import {AppState, Share} from 'react-native';
import type {HeroItem} from '../../api';
import {canNavigate} from '../../navLock';
import {closeOverlay, openPanel, openTrailer} from '../../overlay';
import {createParty, inviteWords, sendPartyState} from '../../party';
import {PLAY_ON} from '../../remote/playOnWords';
import {replaceOffered} from '../../replaceLogic';
import {rootNav} from '../../rootNav';
import {airedOf, asCard, copiesOf, Ep, epCode, epName, fileOf, isWatched, LIKED, progressOf, SeasonOf, upTo} from '../../title/data';
import type {TitlePage} from '../../title/usePage';
import {FAILED} from '../../title/useTitle';
import {WRONG_TITLE} from '../../title/wrong';
import {showToast} from '../../toast';
import {track} from '../../usage';
import {useOffline} from '../offline/store';
import {copyLines} from '../offline/lines';
import {removeWish} from '../offline/wishes';
import {phoneNative} from '../native';
import {useDevices} from '../remote/controller';
import AskSheet from '../sheets/AskSheet';
import ReplaceSheet from '../sheets/ReplaceSheet';
import {sendToTv} from '../remote/playOnTv';
import type {IconName} from '../ui/Icon';
import Menu, {MenuLines} from '../ui/Menu';
import {canDownload, chooseEpisodes, copyOf, download, pressLater, shortly, wishFor} from './device';
import {openVersions} from './Versions';

export const seasonName = (n: number) => (n ? `Season ${n}` : 'Specials');

const STORY = 320;
export const inShort = (story: string | null) => (story && story.length > STORY ? `${story.slice(0, story.lastIndexOf(' ', STORY)).replace(/[\s.,;:]+$/, '')}\u2026` : story);

/** Lots of lines with a hairline between those there are. */
const lots = (...of: MenuLines[]): MenuLines =>
  of
    .map(l => l.filter(Boolean))
    .filter(l => l.length)
    .flatMap((l, i) => (i ? ['-' as const, ...l] : l));

/** What is played, as a TV or a party is told. */
const wire = (page: TitlePage, ep: Ep | null): HeroItem => {
  const {t} = page;
  const id = fileOf(t, ep)!.id;
  return ep
    ? {id, title: ep.name || epName(ep), type: 'episode' as never, showId: t.lib!.id, showTitle: t.name, season: ep.season, episode: ep.episode, imdbId: t.imdbId || undefined, cover: t.poster}
    : {...asCard(t), id};
};
const placeOf = (page: TitlePage, ep: Ep | null) => {
  const p = progressOf(page.t, page.state, ep);
  return p && !p.finished && p.position > 10 ? p.position : 0;
};
const tvLine = (page: TitlePage, ep: Ep | null, tvs: ReturnType<typeof useDevices>): MenuLines[number] =>
  !!fileOf(page.t, ep) &&
  tvs.length > 0 && {
    icon: 'tv',
    label: tvs.length === 1 ? PLAY_ON.buttonFor(tvs[0].name) : 'Play on a TV',
    uiId: 'detail.playontv',
    onPress: () => sendToTv(tvs, wire(page, ep), {position: placeOf(page, ep) ? Math.max(0, placeOf(page, ep) - 4) : null}),
  };
const useTvs = () => useDevices().filter(d => d.caps?.playItem !== false);
const wrongLine = (page: TitlePage, ep: Ep | null): MenuLines[number] => {
  const file = fileOf(page.t, ep);
  const offered = !!file && replaceOffered({libraryId: file.id, kids: page.kids, torrentsOff: page.torrentsOff});
  return (
    offered && {
      icon: 'warn',
      label: WRONG_TITLE,
      uiId: ep ? 'detail.episode.replace' : 'detail.replace',
      onPress: () => openPanel(<ReplaceSheet libraryId={file.id} title={ep ? `${page.t.name}, ${epCode(ep)}` : page.t.name} onAll={() => openVersions(page, ep, true)} onClose={closeOverlay} />),
    }
  );
};
const versionsLine = (page: TitlePage, ep: Ep | null): MenuLines[number] => {
  const n = copiesOf(page.t, ep).length;
  return (
    ((page.canGet && !page.kids) || n > 1) && {
      icon: 'versions',
      label: 'Versions',
      value: n > 1 ? String(n) : null,
      uiId: ep ? 'detail.episode.download' : 'detail.sources',
      onPress: () => openVersions(page, ep),
    }
  );
};

/** Once the app is in front again: a system sheet that comes up takes it to the back first. */
const whenBack = (then: () => void) => {
  const go = () => {
    clearTimeout(never);
    sub.remove();
    then();
  };
  const sub = AppState.addEventListener('change', st => (st === 'active' ? go() : clearTimeout(never)));
  const never = setTimeout(go, 1500);
};
const askWho = (page: TitlePage, ep: Ep | null) => {
  const nav = rootNav().nav as unknown as {push: (screen: string, params: object) => void};
  const it = wire(page, ep);
  const start = async (to: string[], first?: (code: string) => Promise<unknown>) => {
    try {
      const p = await createParty({id: it.id, title: it.title, showTitle: it.showTitle, season: it.season, episode: it.episode, cover: it.cover} as never, to);
      sendPartyState(false, placeOf(page, ep), 'sync');
      const watch = () => canNavigate(nav as never) && nav.push('Player', {id: it.id, title: it.title, party: p.code});
      if (!first) return watch();
      await first(p.code);
      whenBack(watch);
    } catch (e) {
      showToast((e as Error)?.message || FAILED);
    }
  };
  const link = (code: string) => Share.share({message: inviteWords(ep ? `${page.t.name} ${epCode(ep)}` : page.t.name, code), title: 'Watch together'}).catch(() => {});
  openPanel(<AskSheet title={it} start={to => void start(to)} link={() => void start([], link)} />);
};

export const openMore = (page: TitlePage) => openPanel(<More page={page} />);
function More({page}: {page: TitlePage}) {
  const {t, place, canGet, kids} = page;
  const tvs = useTvs();
  const {ep} = place;
  const file = fileOf(t, ep);
  const seen = !t.isShow && isWatched(t, page.state, null);
  return (
    <Menu
      title={t.name}
      onClose={closeOverlay}
      lines={lots(
        [
          tvLine(page, ep, tvs),
          place.resume && {icon: 'replay', label: 'Start from the beginning', uiId: 'detail.restart', onPress: () => page.play(ep, true)},
          !t.isShow && {icon: 'eye', label: seen ? 'Mark as not watched' : 'Mark as watched', uiId: 'detail.watched', onPress: () => page.mark([null], !seen)},
        ],
        // (a show's versions, and what is wrong with one, are its episodes': their own menus)
        t.isShow ? [] : [versionsLine(page, null), wrongLine(page, null)],
        [
          !!file && !kids && {icon: 'people', label: 'Watch together', uiId: 'detail.party', onPress: () => askWho(page, ep)},
          // (on the picture itself until it has been begun)
          place.begun && t.trailers.length > 0 && {icon: 'clapper', label: 'Trailer', uiId: 'detail.trailer', onPress: () => trailer(page)},
          !file &&
            canGet &&
            !kids &&
            (!t.isShow || !!ep) && {icon: 'play', label: 'Play without waiting', sub: 'It may stop now and then', uiId: 'detail.source.play', onPress: () => page.straight(ep)},
        ],
      )}
    />
  );
}
export const trailer = ({t}: TitlePage) => openTrailer(t.trailers, t.name, {imdbId: t.imdbId, type: t.isShow ? 'show' : 'movie', year: t.year});

export const openSeason = (page: TitlePage, season: SeasonOf) => openPanel(<SeasonMenu page={page} season={season} />);
function SeasonMenu({page, season}: {page: TitlePage; season: SeasonOf}) {
  const {t, state} = page;
  const aired = airedOf(season);
  const all = aired.length > 0 && aired.every(e => isWatched(t, state, e));
  const name = seasonName(season.number);
  return (
    <Menu
      title={name}
      onClose={closeOverlay}
      lines={[
        aired.length > 0 && {
          icon: 'eye',
          label: `Mark the season as ${all ? 'not watched' : 'watched'}`,
          uiId: 'detail.season.watched',
          onPress: () => page.mark(aired, !all, `${name}: ${all ? 'not watched' : 'watched'}`),
        },
        canDownload() &&
          !page.kids && {
          icon: 'downloadDevice',
          label: 'Download episodes',
          sub: 'To watch without internet',
          uiId: 'detail.offline.choose',
          onPress: () => chooseEpisodes(t, season.episodes[0], id => !!state?.progress?.[id]?.finished),
        },
      ]}
    />
  );
}

export const openEpisode = (page: TitlePage, ep: Ep) => {
  phoneNative.haptic('long');
  openPanel(<EpisodeMenu page={page} ep={ep} />);
};
function EpisodeMenu({page, ep}: {page: TitlePage; ep: Ep}) {
  const {t, state} = page;
  const tvs = useTvs();
  const seen = isWatched(t, state, ep);
  const copy = copyOf(useOffline(), t, ep);
  const wish = ep.local ? null : wishFor(t, ep);
  const device: MenuLines = !canDownload() || page.kids
    ? []
    : copy
    ? copyLines(copy).filter(Boolean).map((l, i) => l && l !== '-' && {...l, ...(i ? null : {sub: shortly(copy) === 'Downloaded' ? 'From this device' : shortly(copy)})})
    : ep.local
    ? [{icon: 'downloadDevice', label: 'Download', sub: 'To watch without internet', uiId: 'detail.episode.offline', onPress: () => download(t, ep)}]
    : wish
    ? [wish.scope === 'title' && {icon: 'close', label: "Don't download it", sub: "It comes when it's ready", uiId: 'detail.offline.wish', onPress: () => removeWish(wish.id)}]
    : [page.canGet && {icon: 'downloadDevice', label: 'Download', sub: 'To watch without internet', uiId: 'detail.episode.offline', onPress: () => pressLater(t, ep, () => page.bring(ep))}];
  return (
    <Menu
      title={epName(ep)}
      note={inShort(ep.story)}
      onClose={closeOverlay}
      lines={lots(
        [
          !seen && placeOf(page, ep) > 0 && {icon: 'replay', label: 'Start from the beginning', uiId: 'detail.restart', onPress: () => page.play(ep, true)},
          {icon: 'eye', label: seen ? 'Mark as not watched' : 'Mark as watched', uiId: 'detail.episode.watched', onPress: () => page.mark([ep], !seen)},
          ep.season > 0 && ep.episode > 1 && {icon: 'check', label: 'Watched up to here', uiId: 'detail.season.watched', onPress: () => page.mark(upTo(t, ep), true, `Watched up to ${epCode(ep)}`)},
        ],
        [...device, tvLine(page, ep, tvs)],
        [versionsLine(page, ep), wrongLine(page, ep)],
      )}
    />
  );
}

export const RATE_ICONS: Record<number, IconName> = {5: 'heart', 4: 'thumb', 1: 'thumbDown'};
/** Three words. The one that was said takes itself back. */
export const openRate = ({liked, rate}: TitlePage) =>
  openPanel(
    <Menu
      title="What did you think?"
      onClose={closeOverlay}
      lines={LIKED.map(l => ({
        icon: RATE_ICONS[l.stars],
        label: l.label,
        chosen: l === liked,
        uiId: 'detail.rate',
        onPress: () => {
          phoneNative.haptic('tick');
          rate?.(l === liked ? 0 : l.stars);
          track('feat', {f: 'rate'});
        },
      }))}
    />,
  );
