// Hold OK on a card: what can be done with that title, what fits the row it is in first
// (the website's js/cardmenu.js).
import React, {useEffect, useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import Line from './Line';
import Sheet, {Say} from './Sheet';
import {api, artSrc, HeroItem, ImgSource, LIST_ADDED} from '../api';
import {lyingPictures} from '../cardArt';
import {afterFocusLeaves} from '../focus';
import {holdKnown} from '../holdHint';
import {hear, householdChanged} from '../householdLive';
import {fromLine, ltr, noteLineShown, titleKey, WORDS as HH} from '../householdRecs';
import {nameOf} from '../leadWords';
import {listable, onMyList, onMyListKept, setMyList} from '../myList';
import {useMe} from '../navSection';
import {openItem} from '../openItem';
import {closeOverlay, openRecommend, Peek} from '../overlay';
import {titleParams} from '../pageAhead';
import {currentRouteName, pushScreen, rootNav} from '../rootNav';
import {showToast} from '../toast';
import {track} from '../usage';
import {listThere} from '../useMyList';
import {lengthWords} from '../when';
import theme from '../theme';

const {colors, fontSize} = theme;
const FAILED = 'That did not work. Try again.';

export default function TitleMenu({item, onRemove, lead, listed: beside, onAnother, onDismiss}: {item: HeroItem; onRemove?: (item: HeroItem) => void} & Peek) {
  const {profileId, nav} = rootNav();
  const kids = !!useMe(profileId!)?.kids;
  const episode = !!item.showId && item.type !== 'show';
  // a file that is here: the only thing that can be marked, and that plays without choosing
  const here = item.source !== 'stream' && !!item.id && !/^(torrent\||tt\d)/.test(String(item.id));
  const plays = episode ? here : here && item.type === 'movie';
  const inList = currentRouteName() === 'MyList';
  // (what was last read of both, until the server has said: every line is there in the first frame)
  const [listed, setListed] = useState(() => inList || (listable(item) ? onMyListKept(item, listThere()) : null));
  const [seen, setSeen] = useState(() => {
    const known = item.progress ? {[item.id]: item.progress} : plays && api.stateKept(profileId!)?.progress;
    return known ? !!known[item.id]?.finished : null;
  });
  useEffect(() => {
    holdKnown();
    track('feat', {f: 'peek'});
    if (!profileId) return;
    let live = true;
    if (listable(item)) onMyList(profileId, item).then(on => live && setListed(on), () => {});
    if (plays && !item.progress) api.state(profileId).then(s => live && setSeen(!!s.progress?.[item.id]?.finished), () => {});
    return () => {
      live = false;
    };
  }, [item, plays, profileId]);

  const p = item.progress;
  const left = p && !p.finished && p.duration > 0 && p.position > 10 ? p.duration - p.position : 0;
  const pictures = lyingPictures(item);
  const [bad, setBad] = useState(0);
  const art = artSrc(pictures[bad], 128).src;
  const about = episode ? `Season ${item.season}, episode ${item.episode}` : [item.year, item.type === 'show' ? 'Show' : item.type ? 'Movie' : null].filter(Boolean).join(', ');
  const from = item.hh?.from?.length ? item.hh : null;

  // This panel gives focus back to its card first, so whatever opens next returns there too.
  const then = (go: () => void) => () => {
    closeOverlay();
    afterFocusLeaves(go);
  };
  const play = () => {
    closeOverlay();
    if (plays && !episode) pushScreen('Player', {id: item.id, title: item.title});
    else openItem(nav, item);
  };
  const page = () => {
    closeOverlay();
    // (a page made while focus was on the card is the one that comes; a show's says from the start whose it is)
    pushScreen('Detail', episode ? {item: {id: item.showId!, title: item.showTitle || item.title, type: 'show', cover: item.cover, seriesKey: item.seriesKey}} : titleParams(item));
  };
  const list = async () => {
    const on = !listed;
    closeOverlay();
    try {
      await setMyList(profileId!, item, on);
      showToast(on ? LIST_ADDED : 'Removed from My List');
      if (from) householdChanged();
    } catch {
      showToast(FAILED);
    }
  };
  const watched = async () => {
    const on = !seen;
    closeOverlay();
    try {
      await api.markWatched(profileId!, [{itemId: item.id, watched: on, duration: item.duration || p?.duration || 1}]);
      showToast(on ? 'Marked as watched' : 'Marked as not watched');
      householdChanged(); // (Home reads its rows again)
    } catch {
      showToast(FAILED);
    }
  };
  const notForMe = async () => {
    closeOverlay();
    try {
      await api.householdDismiss(profileId!, from!.key);
      track('feat', {f: 'hhrec-dismiss'});
      showToast(HH.hidden);
      householdChanged(hh => hh.key === from!.key);
    } catch {
      showToast(FAILED);
    }
  };

  // (the TV's lines cannot be pressed: hearing from them again is in Settings, Watching)
  const mute = async (who: {id: string; name: string}) => {
    closeOverlay();
    try {
      await hear(profileId!, who.id, false);
      showToast(`No more from ${who.name}`);
    } catch {
      showToast(FAILED);
    }
  };

  const mine = listed !== null && <Line key="l" icon={listed ? 'check' : 'plus'} label={listed ? 'Remove from My List' : 'Add to My List'} uiId="menu.mylist" onPress={list} />;
  const lines = [
    onAnother && <Line key="a" icon="refresh" label="Suggest another" uiId="home.hero.another" onPress={then(onAnother)} />,
    onDismiss && <Line key="z" icon="thumbDown" label="Not for me" uiId="home.hero.dismiss" onPress={then(onDismiss)} />,
    inList && mine,
    onRemove && <Line key="x" icon="close" label="Remove from Continue Watching" uiId="menu.remove" onPress={then(() => onRemove(item))} />,
    from && <Line key="n" icon="thumbDown" label="Not for me" uiId="menu.dismiss" onPress={notForMe} />,
    plays && !lead && <Line key="p" icon="play" label={left ? 'Resume' : 'Play'} value={left ? `${lengthWords(left)} left` : null} uiId="menu.play" onPress={play} />,
    !lead && <Line key="d" icon={episode ? 'tv' : 'info'} label={episode ? 'Episodes' : 'Details'} uiId="menu.details" onPress={page} />,
    !inList && !beside && mine,
    plays && seen !== null && <Line key="w" icon="xray" label={seen ? 'Mark as not watched' : 'Mark as watched'} uiId="menu.watched" onPress={watched} />,
    !!titleKey(item) && <Line key="r" icon="send" label="Share" uiId="menu.recommend" onPress={then(() => openRecommend(item))} />,
    ...((!kids && from?.from) || []).slice(0, 3).map(f => !!f.id && <Line key={`m${f.id}`} icon="close" label={`No more from ${f.name}`} sub="They aren't told" uiId="menu.mute" onPress={() => mute(f)} />),
  ].filter(Boolean) as React.ReactElement[];

  return (
    <Sheet
      onClose={closeOverlay}
      head={
        <View style={styles.head}>
          <View style={styles.art}>{art ? <Image key={bad} source={art as ImgSource} style={styles.pic} resizeMode="cover" fadeDuration={0} onError={() => setBad(n => n + 1)} /> : null}</View>
          <View style={styles.words}>
            <Text style={styles.name} numberOfLines={2}>
              {nameOf(item)}
            </Text>
            {about ? (
              <Text style={styles.about} numberOfLines={1}>
                {about}
              </Text>
            ) : null}
          </View>
        </View>
      }>
      {from ? <Say faint>{ltr(from.note && from.noteBy ? noteLineShown(from.note, from.noteBy) : fromLine(from.from.map(f => f.name)))}</Say> : null}
      {lines.map((l, i) => (i ? l : React.cloneElement(l as React.ReactElement<{focus?: boolean}>, {focus: true})))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  head: {flexDirection: 'row', gap: 14, alignItems: 'center'},
  art: {width: 128, height: 72, borderRadius: 10, overflow: 'hidden', backgroundColor: colors.picture},
  pic: {width: 128, height: 72},
  words: {flex: 1, minWidth: 0},
  name: {color: colors.text, fontSize: 20, lineHeight: 25, fontWeight: '700'},
  about: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 21, marginTop: 2},
});
