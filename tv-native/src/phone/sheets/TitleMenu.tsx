// The menu of a title: hold a card, or press its three dots. What fits the row it is in comes first.
// Opened with overlay.ts openPeek (what else it can be told is there: Peek).
import React, {useEffect, useState} from 'react';
import {api, HeroItem, LIST_ADDED} from '../../api';
import {resumePoint} from '../../episodeRules';
import {hear, householdChanged} from '../../householdLive';
import {fromLine, titleKey} from '../../householdRecs';
import {listable, onMyList, setMyList} from '../../myList';
import {useMe} from '../../navSection';
import {closeOverlay, openRecommend, Peek} from '../../overlay';
import {pushScreen, rootNav} from '../../rootNav';
import {openItem} from '../../openItem';
import {showToast} from '../../toast';
import {track} from '../../usage';
import {PLAY_ON} from '../../remote/playOnWords';
import {useDevices} from '../remote/controller';
import {sendToTv} from '../remote/playOnTv';
import Menu, {MenuLines} from '../ui/Menu';

const FAILED = "That didn't work. Try again.";
const OFF_LIST = 'Remove from My List';
const isEpisode = (i: HeroItem) => !!i.showId && i.type !== 'show';
const isStream = (i: HeroItem) => String(i.id || '').startsWith('torrent|');
/** The player can take it as it is: an episode or a film that is here, or a stream chosen once. */
const canPlay = (i: HeroItem) => !!i.id && (isEpisode(i) || isStream(i) || (i.type === 'movie' && i.source !== 'stream'));

export default function TitleMenu({item, onRemove, removeLabel = 'Remove from this row', lead, listed: beside, onAnother, onDismiss}: {item: HeroItem; onRemove?: (i: HeroItem) => void} & Peek) {
  const {profileId, nav} = rootNav();
  const me = profileId!;
  const kids = !!useMe(me)?.kids;
  const episode = isEpisode(item);
  const plays = canPlay(item);
  const here = plays && !isStream(item);
  const tvs = useDevices().filter(d => d.caps?.playItem !== false);
  const [listed, setListed] = useState(removeLabel === OFF_LIST);
  const [seen, setSeen] = useState(!!item.progress?.finished);
  useEffect(() => {
    track('feat', {f: 'cardmenu'});
    let on = true;
    if (listable(item)) onMyList(me, item).then(v => on && setListed(v), () => {});
    if (here && !item.progress) api.state(me).then(s => on && setSeen(!!s.progress?.[item.id]?.finished), () => {});
    return () => {
      on = false;
    };
  }, [item, here, me]);
  const p = item.upNext ? null : item.progress;
  const going = !!p && !p.finished && p.position > 10;
  const hh = item.hh?.from?.length ? item.hh : null;
  const failed = () => showToast(FAILED);

  const list = () =>
    setMyList(me, item, !listed).then(() => {
      const back = () => setMyList(me, item, true).then(() => {}, failed);
      if (listed) showToast('Removed from My List', 5200, {label: 'Undo', onPress: back});
      else showToast(LIST_ADDED);
      if (hh) householdChanged();
    }, failed);
  // (Undo is the same in the other direction: the server puts back the place a mark covered)
  const mark = (on: boolean, back?: {label: string; onPress: () => void}) =>
    api.markWatched(me, [{itemId: item.id, watched: on, duration: item.duration || item.progress?.duration || 1}]).then(() => {
      if (back) showToast(on ? 'Marked as watched' : 'Marked as not watched', 5200, back);
      householdChanged(); // (Home reads its rows again)
    }, failed);
  const watched = () => mark(!seen, {label: 'Undo', onPress: () => void mark(seen)});
  const notForMe = () =>
    api.householdDismiss(me, hh!.key).then(() => {
      track('feat', {f: 'hhrec-dismiss'});
      householdChanged(x => x.key === hh!.key);
      const back = () => api.householdDismiss(me, hh!.key, true).then(() => householdChanged(), () => showToast("Couldn't undo that"));
      showToast('Hidden from your recommendations', 5200, {label: 'Undo', onPress: back});
    }, failed);
  const mute = (who: {id: string; name: string}) =>
    hear(me, who.id, false).then(() => {
      const back = () => hear(me, who.id, true).catch(() => showToast("Couldn't undo that. Try again."));
      showToast(`No more from ${who.name}`, 5200, {label: 'Undo', onPress: back});
    }, failed);

  const lines: MenuLines = [
        onAnother && {icon: 'switch', label: 'Suggest another', uiId: 'home.hero.another', onPress: onAnother},
        onDismiss && {icon: 'thumbDown', label: 'Not for me', uiId: 'home.hero.dismiss', onPress: onDismiss},
        onRemove && {icon: 'close', label: removeLabel, uiId: 'menu.remove', onPress: () => onRemove(item)},
        hh && {icon: 'thumbDown', label: 'Not for me', sub: fromLine(hh.from.map(f => f.name)), uiId: 'menu.dismiss', onPress: notForMe},
        !lead &&
          plays && {
            icon: 'play',
            label: going ? 'Resume' : 'Play',
            uiId: 'menu.play',
            onPress: () => (episode || isStream(item) ? openItem(nav, item) : pushScreen('Player', {id: item.id, title: item.title})),
          },
        !lead && {
          icon: episode ? 'episodes' : 'info',
          label: episode ? 'Episodes' : 'Details',
          uiId: 'menu.details',
          onPress: () => pushScreen('Detail', {item: episode ? {id: item.showId!, title: item.showTitle || item.title, type: 'show'} : item}),
        },
        listable(item) &&
          !beside &&
          !(onRemove && removeLabel === OFF_LIST) && {icon: listed ? 'minus' : 'plus', label: listed ? OFF_LIST : 'Add to My List', uiId: 'menu.mylist', onPress: list},
        here && {icon: 'eye', label: seen ? 'Mark as not watched' : 'Mark as watched', uiId: 'menu.watched', onPress: watched},
        here &&
          tvs.length > 0 && {
            icon: 'tv',
            label: tvs.length === 1 ? PLAY_ON.buttonFor(tvs[0].name) : 'Play on a TV',
            uiId: 'menu.playontv',
            onPress: () => sendToTv(tvs, item, {position: resumePoint(p, p?.duration)}),
          },
        !!titleKey(item) && {icon: 'recommend', label: 'Share', uiId: 'menu.recommend', onPress: () => openRecommend(item)},
        ...((!kids && hh?.from) || []).slice(0, 3).map((f): MenuLines[number] => !!f.id && {icon: 'volumeOff', label: `No more from ${f.name}`, sub: "They aren't told", uiId: 'menu.mute', onPress: () => mute(f)}),
      ];
  return <Menu title={episode ? item.showTitle || item.title : item.title} onClose={closeOverlay} lines={lines} />;
}
