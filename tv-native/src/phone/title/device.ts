// Download, on a title's page: onto this phone. What a press does, and what the button says meanwhile. One
// that is not on the server yet is wished for, and comes by itself when it lands.
import {api, Item} from '../../api';
import type {Ep, Title} from '../../title/data';
import {copiesOf, epCode, epName, fileOf} from '../../title/data';
import {showToast} from '../../toast';
import {openChooser} from '../offline/ChooseSheet';
import {chooseQuality} from '../offline/choose';
import {markOf, pctOf} from '../offline/rules';
import {cancelOffline, offlineAvailable, pauseOffline, removeOffline, resumeOffline, Saved, saveOffline} from '../offline/store';
import {toggleWish} from '../offline/wishAsk';
import {removeWish, wishOf} from '../offline/wishes';
import {pushPhone} from '../nav';
import type {IconName} from '../ui/Icon';
import type {MenuLines} from '../ui/Menu';

/** One word for where a copy stands. */
export const shortly = (c: Saved | null | undefined): string => {
  const st = markOf(c);
  if (st === 'none') return 'Download';
  if (st === 'saved') return 'Downloaded';
  if (st === 'saving') return `${pctOf(c!.pct)}%`;
  return st === 'paused' ? 'Paused' : st === 'failed' ? 'Try again' : 'Waiting';
};
/** The copy on this phone, whichever version of it that is. */
export const copyOf = (all: Saved[], t: Title, ep: Ep | null): Saved | null => {
  const ids = copiesOf(t, ep).map(c => c.id);
  return all.find(c => ids.includes(c.id)) || null;
};
export const isHere = (c: Saved | null | undefined) => markOf(c) === 'saved';

const save = (t: Title, ep: Ep | null, item: Item) =>
  saveOffline(
    {
      id: item.id,
      title: ep ? ep.name || epName(ep) : t.name,
      ...(ep ? {showId: t.lib?.id || null, showTitle: t.name, season: ep.season, episode: ep.episode} : {}),
      year: t.year,
      cover: t.lib?.cover || t.poster,
      duration: item.duration,
      subtitles: (item.subtitles || []).filter(x => !!x.url).map(x => ({label: x.label, lang: x.lang, url: x.url})),
      originalLanguage: item.originalLanguage || null,
    },
    chooseQuality(ep ? `${t.name}, ${epCode(ep)}` : t.name),
  );

/** What can be done with a copy that is here or on its way. */
export const copyLines = (c: Saved): MenuLines => {
  const st = markOf(c);
  const stop = {icon: 'close' as IconName, label: 'Stop', uiId: 'saved.job.cancel', onPress: () => cancelOffline(c.id)};
  if (st === 'saved')
    return [
      {icon: 'play', label: 'Play', uiId: 'saved.play', onPress: () => pushPhone('OfflinePlayer', {id: c.id})},
      {icon: 'trash', label: 'Remove from this device', uiId: 'saved.remove', onPress: () => removeOffline(c.id)},
    ];
  if (st === 'paused') return [{icon: 'play', label: 'Carry on', uiId: 'saved.job.resume', onPress: () => resumeOffline(c.id)}, stop];
  if (st === 'failed') return [{icon: 'replay', label: 'Try again', uiId: 'saved.job.retry', onPress: () => resumeOffline(c.id)}, stop];
  return [{icon: 'pause', label: 'Pause', uiId: 'saved.job.pause', onPress: () => pauseOffline(c.id)}, stop];
};

/** The file of a film, or of an episode, onto this phone. */
export async function download(t: Title, ep: Ep | null) {
  const id = fileOf(t, ep)?.id;
  if (!id) return;
  try {
    save(t, ep, ep ? await api.item(id) : t.lib!);
  } catch (e) {
    showToast((e as Error)?.message || "That didn't work. Try again.");
  }
}

export const canDownload = offlineAvailable;
export const wishFor = (t: Title, ep: Ep | null) =>
  t.imdbId ? wishOf(ep ? {type: 'show', imdbId: t.imdbId, season: ep.season, episode: ep.episode} : {type: 'movie', imdbId: t.imdbId}) : null;
/** Not here yet: it comes onto this phone when it is ready. `get`: has the server fetch it. */
export async function pressLater(t: Title, ep: Ep | null, get: () => void) {
  const name = ep ? `${t.name}, ${epCode(ep)}` : t.name;
  const w = wishFor(t, ep);
  if (w && w.state !== 'failed') return showToast(`${name} comes onto this device when it is ready`, undefined, 5200, {label: 'Undo', onPress: () => removeWish(w.id)});
  await toggleWish(
    {type: ep ? 'show' : 'movie', imdbId: t.imdbId!, title: ep ? ep.name || epName(ep) : t.name, ...(ep ? {season: ep.season, episode: ep.episode, showTitle: t.name} : {}), poster: t.poster, duration: t.length || null},
    name,
  );
  if (wishFor(t, ep)) get();
}
/** Which episodes, a season at a time. */
export const chooseEpisodes = (t: Title, from: {season: number; episode: number} | null, finished: (libId: string) => boolean) =>
  openChooser({
    title: t.name,
    showId: t.lib?.id || null,
    imdbId: t.imdbId,
    poster: t.poster,
    seasons: t.seasons.map(s => ({
      number: s.number,
      episodes: s.episodes.map(e => ({season: e.season, episode: e.episode, title: e.name || `Episode ${e.episode}`, libId: e.local?.id || null, duration: e.local?.duration, sizeBytes: e.local?.sizeBytes, aired: !!e.local || !e.released || Date.parse(e.released) <= Date.now()})),
    })),
    from,
    finished,
  });
