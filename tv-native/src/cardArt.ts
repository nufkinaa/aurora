// The picture a card draws and the address it asks for, in one place: Card.tsx draws it,
// artPrefetch.ts fetches it before the card exists, and the image caches are keyed by the address.
import {artPath, artPx, imgSrc, HeroItem, ImgSource} from './api';

export const CARD_W = 124;
export const CARD_H = 186;
export const WIDE_W = 176;
export const WIDE_H = 99;
// The AI page's results grid: six per row, still readable from the sofa.
export const COMPACT_W = 116;
export const COMPACT_H = 174;
// Continue Watching.
export const FRAME_W = 224;
export const FRAME_H = 140;

// A cover-fitted 16:9 picture on the 16:10 frame card is height-bound: this is how wide it is drawn.
export const FRAME_ART_W = Math.ceil((FRAME_H * 16) / 9);

export type CardShape = {wide?: boolean; frame?: boolean; compact?: boolean};
export type CardArt = {
  isEpisode: boolean;
  landscape: boolean;
  /** The server cuts the moment you stopped on (a frame card mid-way). */
  canFrame: boolean;
  /** The picture's address as the JSON carried it (or the frame's path). */
  picture: string | null | undefined;
  /** How wide it is drawn, dp. */
  artDp: number;
  /** The sized address (`?w=`), when the server can size this picture. */
  sizedPath: string | null;
  /** What the card's <Image> is given. */
  src: ImgSource | null;
  /** The address the blur-up placeholder is keyed by (blur.ts). */
  blurKey: string | null | undefined;
};

export function cardArt(item: HeroItem, {wide, frame, compact}: CardShape = {}): CardArt {
  const isEpisode = !!item.showId && item.type !== 'show';
  const landscape = !!wide || isEpisode;
  const prog = item.progress;
  // A frame card shows the moment you stopped on when the server can cut it, else the title's
  // landscape art, else the poster.
  const canFrame = !!(frame && prog && prog.position > 20 && item.id && !String(item.id).startsWith('torrent|'));
  const picture = canFrame
    ? `/img/frame/${encodeURIComponent(item.id)}?t=${Math.floor(prog!.position)}`
    : (frame && !isEpisode && item.backdrop) || item.cover || item.poster;
  // At the size it is drawn, when the server can size it (not a frame, not a host it does not proxy).
  const artDp = frame
    ? (!isEpisode && item.backdrop) || isEpisode
      ? FRAME_ART_W
      : FRAME_W
    : landscape
    ? WIDE_W
    : compact
    ? COMPACT_W
    : CARD_W;
  const sizedPath = canFrame ? null : artPath(picture, artPx(artDp));
  const src = imgSrc(sizedPath || picture);
  // A still has no placeholder of its own: it borrows the title's art.
  const blurKey = canFrame
    ? item.backdrop || item.cover || item.poster
    : (frame && !isEpisode && item.backdrop) || item.cover || item.poster;
  return {isEpisode, landscape, canFrame, picture, artDp, sizedPath, src, blurKey};
}

/** The card's picture, when it is one that can be fetched ahead and land in
 *  the cache under the key the card will look up: the card draws it with
 *  `resizeMethod="auto"` (no resize options in the key) only when the server
 *  sized it, or it is a resume frame. An unsized picture is drawn with
 *  "resize" — keyed by the VIEW's pixel size — and is left to the card. */
export function prefetchable(item: HeroItem, shape: CardShape = {}): ImgSource | null {
  const a = cardArt(item, shape);
  return a.src && (a.canFrame || a.sizedPath) ? a.src : null;
}
