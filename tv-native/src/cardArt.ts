// The picture a card draws and the address it asks for, in one place: Card.tsx draws it,
// artPrefetch.ts fetches it before the card exists, and the image caches are keyed by the address.
import {artPath, artPx, imgSrc, HeroItem, ImgSource} from './api';
import {imdbOf} from './leadWords';

export const CARD_W = 124;
export const CARD_H = 186;
export const WIDE_W = 176;
export const WIDE_H = 99;
// Continue Watching: 16:9.
export const FRAME_W = 212;
export const FRAME_H = 119;
// How a lying card grows with the focus: by as many dp as a poster does, so that its ring too leaves a
// strip of dark before the next card.
export const LYING_SCALE = 1.03;

type CardShape = {wide?: boolean; frame?: boolean};
type CardArt = {
  isEpisode: boolean;
  landscape: boolean;
  /** What it tries when that picture does not come. */
  second: string | null;
  /** How wide it is drawn, dp. */
  artDp: number;
  /** The sized address (`?w=`), when the server can size this picture. */
  sizedPath: string | null;
  /** What the card's <Image> is given. */
  src: ImgSource | null;
  /** The address the blur-up placeholder is keyed by (blur.ts). */
  blurKey: string | null | undefined;
};

export function cardArt(item: HeroItem, {wide, frame}: CardShape = {}): CardArt {
  const isEpisode = !!item.showId && item.type !== 'show';
  const landscape = !!wide || isEpisode;
  // Continue Watching shows the title's own artwork, as the website and the phone do. (It was the very frame
  // you stopped on: often a black one, or somebody's back.)
  const own = frame ? lyingPictures(item) : [item.cover || item.poster];
  const found = otherPoster({imdbId: item.imdbId, type: isEpisode ? 'show' : item.type, title: String(item.showTitle || item.title || ''), year: item.year});
  const [picture, second] = [...new Set([...own, found])].filter((p): p is string => !!p);
  // At the size it is drawn, when the server can size it (not a host it does not proxy).
  const artDp = frame ? FRAME_W : landscape ? WIDE_W : CARD_W;
  const sizedPath = artPath(picture, artPx(artDp));
  const src = imgSrc(sizedPath || picture);
  return {isEpisode, landscape, second: second || null, artDp, sizedPath, src, blurKey: picture};
}

/** The card's picture, when it is one that can be fetched ahead and land in
 *  the cache under the key the card will look up: the card draws it with
 *  `resizeMethod="auto"` (no resize options in the key) only when the server
 *  sized it. An unsized picture is drawn with
 *  "resize" — keyed by the VIEW's pixel size — and is left to the card. */
export function prefetchable(item: HeroItem, shape: CardShape = {}): ImgSource | null {
  const a = cardArt(item, shape);
  return a.sizedPath ? a.src : null;
}

/** The poster the server looks for elsewhere, by the title's number (media/posterfallback.js): for a title whose
 *  own does not come. */
export const otherPoster = (i: {imdbId?: string | null; type?: string; title?: string; year?: number | string | null}): string | null =>
  /^tt\d+$/.test(String(i.imdbId || '')) ? `/img/poster/${i.imdbId}?type=${i.type === 'show' ? 'show' : 'movie'}${i.title ? `&t=${encodeURIComponent(i.title.slice(0, 80))}` : ''}${i.year ? `&y=${i.year}` : ''}` : null;

const HUB = 'https://images.metahub.space';
const backgroundOf = (item: HeroItem) => {
  const id = imdbOf(item);
  return id ? `${HUB}/background/medium/${id}/img` : null;
};
/** A title's lying pictures, best first: the catalogue's, its own (mostly the same one), and last its poster. */
export function lyingPictures(item: HeroItem): string[] {
  return [...new Set([backgroundOf(item), item.backdrop, item.cover || item.poster])].filter(Boolean) as string[];
}

// ---- the first screen of Home and of a title's page ----
const HERO_PX = 1280;
/** A picture at a width the server has it in; without one, as it comes. */
export const sizedArt = (url: string | null | undefined, px: number | null): ImgSource | null => (url ? imgSrc(artPath(url, px) || url) : null);
/** The picture it stands on: the catalogue's artwork, else what the title itself has. */
export const heroArt = (item: HeroItem): ImgSource | null => sizedArt(backgroundOf(item) || item.backdrop, HERO_PX);
/** What stands in for it when it does not come: what the title itself has, if that is another picture (it is the
 *  catalogue's own most of the time), else its poster, of which only the colours can be shown so large. */
export const heroStandIn = (item: HeroItem): {src: ImgSource | null; blur: boolean} => {
  const theirs = backgroundOf(item);
  return theirs && item.backdrop && item.backdrop !== theirs
    ? {src: sizedArt(item.backdrop, HERO_PX), blur: false}
    : {src: sizedArt(item.cover || item.poster, 480), blur: true};
};
/** The title's drawn name. */
export const logoArt = (imdb: string | null): ImgSource | null => sizedArt(imdb && `${HUB}/logo/medium/${imdb}/img`, 640);
