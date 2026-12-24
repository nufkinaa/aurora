// What is playing, in words.
import type {NextEp} from '../../playerRules';
import type {Session} from '../session';

const placeholder = (name: string) => /^Episode \d+$/.test(name);
export const at = (season?: number | null, episode?: number | null) => (season && episode ? `S${season} E${episode}` : '');
/** The one that comes: "S3 E6 · Memory". */
export const nextName = (next: NextEp) => [at(next.season, next.episode), next.name && !placeholder(next.name) ? next.name : ''].filter(Boolean).join(' · ') || next.label;

// The page before puts the episode behind the show's name: known before the server has answered.
const PUT = /\s+·\s+(S\d+)\s*(E\d+)$/;

export const isEpisode = (p: Session) => !!p.s.item?.showId || !!(p.stream?.season && p.stream?.episode) || PUT.test(p.title);
/** The file that plays: of several of one title, the one this person chose answers for the others. */
export const fileOf = (p: Session) => p.s.item?.id || p.id;
/** Its other episodes are here to choose from. */
export const hasEpisodes = (p: Session) => !!p.s.item?.showId && !p.stream;
export const seasonOf = (p: Session) => p.s.item?.season ?? p.stream?.season ?? null;
export const episodeOf = (p: Session) => p.s.item?.episode ?? p.stream?.episode ?? null;

/** The film, or the show. */
export const nameOf = (p: Session) => {
  const it = p.s.item;
  return it?.showTitle || p.title.replace(PUT, '') || it?.title || '';
};
/** "S3 E5 · Memory"; a film: its year. */
export const lineOf = (p: Session) => {
  const it = p.s.item;
  const own = p.epTitle || (it?.title && !placeholder(it.title) && it.title !== it.showTitle ? it.title : '');
  const place = at(seasonOf(p), episodeOf(p)) || (PUT.exec(p.title) || []).slice(1).join(' ');
  return place ? [place, own].filter(Boolean).join(' · ') : it?.year ? String(it.year) : '';
};

export const addLabel = (p: Session) => {
  // a streamed film as the history and the others in the room keep it
  p.streamCard = () => {
    const s = p.stream;
    if (!s) return undefined;
    return {
      id: s.id,
      type: s.type,
      title: s.title || p.title,
      year: s.year,
      cover: s.cover,
      backdrop: s.backdrop,
      imdbId: s.imdbId,
      infoHash: s.infoHash,
      season: s.season,
      episode: s.episode,
      videoUrl: s.videoUrl,
      downloadUrl: s.videoUrl,
      transcodeBase: s.transcodeBase,
      transcodeV: s.transcodeV,
      needsTranscode: s.needsTranscode,
      quality: s.quality,
      duration: p.dur || s.duration,
      _isTorrent: true,
    };
  };
  // the title as people are told of it (an episode: its show)
  p.titleLike = () => {
    const s = p.stream;
    if (!s) return p.s.item!;
    return {type: isEpisode(p) ? 'show' : 'movie', imdbId: s.imdbId, title: nameOf(p), cover: s.cover, year: s.year, source: 'stream'};
  };
  // as the history and the reports write it
  p.label = () => {
    const it = p.s.item;
    if (it?.showTitle && it.season != null && it.episode != null) return `${it.showTitle} S${it.season}E${it.episode}`;
    if (p.stream?.season != null && p.stream?.episode != null) return `${p.title || it?.title || ''} S${p.stream.season}E${p.stream.episode}`;
    return it?.title || p.title || '';
  };
};
