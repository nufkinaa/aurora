// "Download episodes": a season at a time, a line an episode, the next three ticked, one button. The ones on
// the server come now, one after another; the others when they are ready.
import React, {useEffect, useMemo, useState} from 'react';
import {FlatList, StyleSheet, Text, View} from 'react-native';
import {closeOverlay, openPanel} from '../../overlay';
import {showToast} from '../../toast';
import Btn from '../ui/Btn';
import Icon from '../ui/Icon';
import Sheet, {useCloseSheet} from '../ui/Sheet';
import Tap from '../ui/Tap';
import Words from '../ui/Words';
import {colors, radius, space, type} from '../theme';
import {choose} from './choose';
import {bytesAt, ChooseEp, ChooseRow, preTicked, standing, tickable, underName, usualSecs} from './chooseRules';
import {batchOf} from './news';
import {fmtSize, markOf, markWords, OfflineQuality} from './rules';
import {freeSpace, offlinePrefs, saveSeveral, useOffline} from './store';
import {sizeFor} from './wishAsk';
import {addWish, useWishes} from './wishes';
import {wishFor, wishOn} from './wishRules';

type ChooseShow = {
  title: string;
  showId?: string | null;
  imdbId?: string | null;
  poster?: string | null;
  seasons: {number: number; episodes: ChooseEp[]}[];
  /** the next one to watch */
  from?: {season: number; episode: number} | null;
  finished?: (libId: string) => boolean;
};
export const openChooser = (show: ChooseShow) => {
  if (show.seasons.some(s => s.number > 0 && s.episodes.length)) openPanel(<Choose show={show} />);
  else showToast('No episodes yet');
};

async function run(show: ChooseShow, picked: ChooseRow[]) {
  const later = picked.filter(r => r.st === 'later' && show.imdbId).map(r => ({type: 'show' as const, imdbId: show.imdbId!, season: r.season, episode: r.episode, title: r.title, showTitle: show.title, poster: show.poster}));
  const wish = async (size: OfflineQuality) => {
    for (const t of later) await addWish(t, size).catch(() => null);
  };
  const now = picked.filter(r => r.st === 'ready').map(r => ({id: r.libId!, title: r.title, showId: show.showId, showTitle: show.title, season: r.season, episode: r.episode, cover: show.poster, duration: r.duration}));
  try {
    if (now.length) return batchOf((await saveSeveral(now, choose, wish)) || [], 'episode', ` of ${show.title}`);
    const size = later.length ? await sizeFor(later[0], later.length) : null;
    if (!size) return;
    await wish(size);
    showToast(later.length === 1 ? "It downloads by itself when it's ready" : "They download by themselves when they're ready");
  } catch {
    showToast("That didn't work. Try again.");
  }
}

function Choose({show}: {show: ChooseShow}) {
  const copies = useOffline();
  const wishes = useWishes();
  const seasons = useMemo(() => show.seasons.filter(s => s.number > 0 && s.episodes.length), [show]);
  const usual = useMemo(() => usualSecs(seasons.flatMap(s => s.episodes)), [seasons]);
  const rows = useMemo(
    () =>
      seasons.flatMap(s =>
        s.episodes.map((e): ChooseRow => {
          const c = e.libId ? copies.find(x => x.id === e.libId) : null;
          const w = !e.libId && show.imdbId ? wishFor(wishes, {type: 'show', imdbId: show.imdbId, season: e.season, episode: e.episode}) : null;
          return {
            ...e,
            key: `${e.season}x${e.episode}`,
            st: standing({here: c?.state === 'done', job: !!c && c.state !== 'done' && c.state !== 'failed', wish: wishOn(w), onServer: !!e.libId}),
            word: c ? markWords(markOf(c), c.pct) : undefined,
            seen: !!e.libId && !!show.finished?.(e.libId),
          };
        }),
      ),
    [seasons, copies, wishes, show],
  );
  const [first] = useState(() => preTicked(rows, show.from));
  const [season, setSeason] = useState(first.season);
  const [ticked, setTicked] = useState(new Set(first.keys));
  const [free, setFree] = useState(0);
  useEffect(() => {
    freeSpace().then(setFree);
  }, []);

  const mine = rows.filter(r => r.season === season);
  const open = mine.filter(tickable);
  const allOn = open.every(r => ticked.has(r.key));
  const flip = (list: ChooseRow[], on: boolean) =>
    setTicked(was => {
      const next = new Set(was);
      for (const r of list) if (on) next.add(r.key);
      else next.delete(r.key);
      return next;
    });
  const picked = rows.filter(r => ticked.has(r.key) && tickable(r));
  const known = offlinePrefs().quality;
  const bytes = picked.reduce((n, r) => n + bytesAt(r, known === 'ask' ? '720' : known, usual), 0);
  const full = free > 0 && bytes > free;
  return (
    <Sheet title="Download episodes" sub={show.title} scroll={false} onClose={closeOverlay} footer={<Foot n={picked.length} note={bytes ? `About ${fmtSize(bytes)}${full ? `. There is room for ${fmtSize(free)}.` : ''}` : ''} full={full} go={() => run(show, picked)} />}>
      <View style={s.top}>
        <Words uiId="offline.choose.season" words={seasons.map(x => ({key: x.number, label: `Season ${x.number}`}))} value={season} onChange={setSeason} style={s.words} />
        {open.length > 1 ? <Btn small quiet uiId="offline.choose.all" label={allOn ? 'Take off all' : `All ${open.length}`} onPress={() => flip(open, !allOn)} style={s.all} /> : null}
      </View>
      <FlatList
        key={season}
        data={mine}
        extraData={ticked}
        keyExtractor={r => r.key}
        renderItem={({item: r}) => <Episode r={r} on={ticked.has(r.key)} onPress={() => flip([r], !ticked.has(r.key))} />}
        initialNumToRender={12}
        nestedScrollEnabled
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        style={s.list}
      />
    </Sheet>
  );
}

function Foot({n, note, full, go}: {n: number; note: string; full: boolean; go: () => void}) {
  const close = useCloseSheet();
  return (
    <View style={s.foot}>
      <Text style={[type.small, s.note, full && s.bad]} accessibilityLiveRegion="polite">
        {note || ' '}
      </Text>
      <Btn primary uiId="offline.choose.save" label={n ? `Download ${n}` : 'Download'} disabled={!n} onPress={() => close(go)} />
    </View>
  );
}

function Episode({r, on, onPress}: {r: ChooseRow; on: boolean; onPress: () => void}) {
  const can = tickable(r);
  const under = underName(r);
  return (
    <Tap flat uiId="offline.choose.pick" hitSlop={0} disabled={!can} onPress={onPress} accessibilityRole={can ? 'checkbox' : undefined} accessibilityState={can ? {checked: on} : undefined} accessibilityLabel={`Episode ${r.episode}, ${r.title}, ${under}`} style={s.line}>
      <View style={s.about}>
        <Text style={[type.name, !can && s.still]} numberOfLines={2}>{`${r.episode}. ${r.title}`}</Text>
        {under ? <Text style={type.small}>{under}</Text> : null}
      </View>
      {can ? (
        <View style={[s.tick, on && s.ticked]}>{on ? <Icon name="check" size={18} color={colors.onPrimary} /> : null}</View>
      ) : (
        <View style={s.mark}>
          <Icon name={r.st === 'saved' ? 'check' : 'downloadDevice'} size={20} color={r.st === 'saved' ? colors.good : colors.textFaint} />
        </View>
      )}
    </Tap>
  );
}

const TICK = 26;
const s = StyleSheet.create({
  top: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12},
  words: {flexShrink: 1, marginLeft: -space.page},
  all: {marginRight: -12},
  list: {flexGrow: 0, flexShrink: 1, marginHorizontal: -8},
  line: {minHeight: 60, paddingVertical: 8, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 16, borderRadius: radius.button, overflow: 'hidden'},
  about: {flex: 1, minWidth: 0},
  still: {color: colors.textFaint},
  tick: {width: TICK, height: TICK, borderRadius: 9, borderWidth: 2, borderColor: colors.textFaint, alignItems: 'center', justifyContent: 'center'},
  ticked: {backgroundColor: colors.primary, borderColor: colors.primary},
  mark: {width: TICK, alignItems: 'center'},
  foot: {gap: 10},
  note: {textAlign: 'center'},
  bad: {color: colors.bad},
});
