// What a copy is, said the same way everywhere (the website's js/formats.js): how sharp, which picture and sound
// it carries, how big, how many share it; and whether a title is on the server at all. Pure.
import type {Copy, HeroItem, Stream} from '../api';
import {resBadge} from '../detailLogic';
import {libraryIdOf} from '../leadWords';
import {airedOf, copiesOf, Ep, Title} from './data';

/** Anything with a sharpness and formats: a file that is here, one to get, a card. */
type What = {quality?: string; height?: number; width?: number; formats?: string[] | null};

export const sharpOf = (c: What): string | null => {
  if (c.quality) return c.quality === '2160p' ? '4K' : c.quality;
  const r = resBadge(c.height, c.width);
  return r === 'HD' ? '1080p' : r;
};

/** How sharp in white, the picture's in gold, the sound's in violet. Words, never a logo. */
export type Tag = {words: string; kind: 'sharp' | 'pic' | 'snd'};
export const tagsOf = (c: What, sharp = true): Tag[] => {
  const first = sharp && sharpOf(c);
  const rest = (c.formats || []).map((words): Tag => ({words, kind: /vision|hdr|hlg/i.test(words) ? 'pic' : 'snd'}));
  return first ? [{words: first, kind: 'sharp'}, ...rest] : rest;
};

export const HERE = 'On the server';
export const NOT_HERE = 'Not on the server yet';
export const isHere = (i: HeroItem) => !!libraryIdOf(i);
/** The same of a card, as far as a card knows. */
export const cardStands = (i: HeroItem) => (isHere(i) ? {here: true, words: HERE, tags: i.type === 'show' ? [] : tagsOf(i)} : {here: false, words: NOT_HERE, tags: []});

/** The same among the facts of a card (the phone's Hero). */
export const hereFacts = (i: HeroItem) => {
  const {here, words, tags} = cardStands(i);
  return [here ? {here: words} : words, ...(tags.length ? [{tags}] : [])];
};

// ---- the rest of it, as small words with icons -----------------------------------------------------------------
export type CopyFact = {icon: 'size' | 'people' | 'disc' | 'globe' | 'cc'; words: string; tone?: 'many' | 'some' | 'few'};
const LANG: Record<string, string> = {EN: 'English', HE: 'Hebrew', HI: 'Hindi', FR: 'French', DE: 'German', ES: 'Spanish', IT: 'Italian', RU: 'Russian', JA: 'Japanese', KO: 'Korean', PT: 'Portuguese', PL: 'Polish', TR: 'Turkish', ZH: 'Chinese'};
const languages = (s: Partial<Stream>) => {
  const l = (s.languages || []).map(c => LANG[c] || c);
  return l.length > 3 ? `${l.length} languages` : l.join(' and ');
};
export const sizeWords = (bytes?: number) => {
  if (!bytes) return null;
  const gb = bytes / 1024 ** 3;
  return gb >= 0.95 ? `${gb.toFixed(1)}\u00a0GB` : `${Math.round(bytes / 1024 ** 2)}\u00a0MB`;
};
// What it was made from, off the release's own tags, and how it is packed.
const MADE = [['REMUX', 'Blu-ray, untouched'], ['BluRay', 'Blu-ray'], ['WEB-DL', 'Web'], ['WEBRip', 'Web'], ['HDRip', 'TV']];
const PACKED: Record<string, string> = {hevc: 'H.265', h265: 'H.265', h264: 'H.264', av1: 'AV1'};
/** Green comes fast, yellow takes a while, red may not come at all. */
export const toneOf = (sharing: number): 'many' | 'some' | 'few' => (sharing >= 30 ? 'many' : sharing >= 5 ? 'some' : 'few');

export function copyFacts(c: Partial<Stream> & Partial<Copy> & {subtitles?: unknown[]}): CopyFact[] {
  const tags = c.tags || [];
  const made = MADE.find(([k]) => tags.includes(k))?.[1];
  const packed = tags.find(x => /^(H\.26[45]|AV1)$/.test(x)) || PACKED[c.video?.codec || ''];
  const subs = c.subtitles?.length;
  const out: (CopyFact | false)[] = [
    {icon: 'size', words: sizeWords(c.sizeBytes) || ''},
    c.seeders !== undefined && {icon: 'people', words: `${c.seeders} sharing`, tone: toneOf(c.seeders)},
    {icon: 'disc', words: [made, packed].filter(Boolean).join(', ')},
    {icon: 'globe', words: languages(c)},
    !!subs && {icon: 'cc', words: `${subs} subtitle${subs === 1 ? '' : 's'}`},
  ];
  return out.filter((f): f is CopyFact => !!f && !!f.words);
}

/** All of it for who hears the screen. */
export const copySays = (c: Partial<Stream> & Partial<Copy>, ...more: (string | null | undefined | false)[]) =>
  [...tagsOf(c).map(t => t.words), ...more, ...copyFacts(c).map(f => f.words)].filter(Boolean).join(', ');

// ---- the most there is to get ----------------------------------------------------------------------------------
const RANK = ['Dolby Vision', 'HDR10+', 'HDR10', 'HLG', 'Dolby Atmos', 'DTS:X', 'DTS-HD MA', 'TrueHD', 'DTS-HD', 'DTS', 'Dolby Digital+', 'Dolby Digital'];
/** How sharp, and the best picture and sound of that sharpness (`good`: the ones that may be taken without asking). */
export const mostOf = (good: Stream[]): {quality: string; formats: string[]} | null => {
  const living = good.some(s => s.seeders >= 5) ? good.filter(s => s.seeders >= 5) : good;
  const quality = ['2160p', '1080p', '720p'].find(q => living.some(s => s.quality === q));
  if (!quality) return null;
  const all = new Set(living.filter(s => s.quality === quality).flatMap(s => s.formats || []));
  const best = (from: number, to?: number) => RANK.slice(from, to).find(f => all.has(f));
  return {quality, formats: [best(0, 4), best(4)].filter((f): f is string => !!f)};
};

/** The line of a title's page: is it on the server, and what is it (`most`: of one that is not, the most there is to
 *  get). Null: there is nothing sure to say. */
export function standing(t: Title, ep: Ep | null, most: ReturnType<typeof mostOf>): {here: boolean; words: string; tags: Tag[]} | null {
  if (t.lib?.unavailable) return null;
  if (!t.isShow) return t.lib ? {here: true, words: HERE, tags: tagsOf(t.lib)} : {here: false, words: NOT_HERE, tags: most ? tagsOf(most) : []};
  const all = t.seasons.filter(s => s.number > 0).flatMap(airedOf);
  if (!all.length) return null;
  const have = all.filter(e => e.local).length;
  if (!have) return {here: false, words: NOT_HERE, tags: []};
  const file = ep && copiesOf(t, ep).find(c => c.id === ep.local?.id);
  return {here: true, words: have < all.length ? `${have} of ${all.length} episodes ${HERE.toLowerCase()}` : HERE, tags: file ? tagsOf(file) : []};
}

// ---- all files, in groups ----------------------------------------------------------------------------------------
export const SHARPNESS = ['2160p', '1080p', '720p', 'SD'] as const;
export const groupOf = (s: Stream) => (['2160p', '1080p', '720p'].includes(s.quality) ? s.quality : 'SD');
export const groupName = (q: string) => (q === '2160p' ? '4K' : q === 'SD' ? 'Less than 720p' : q);
export type FileRow = {head: string; count: number} | {file: Stream};
/** The rows of the list: a heading before each sharpness when there are several, and none over the only one. The
 *  best choice first, then the ones most people share. */
export const fileRows = (streams: Stream[], only: string | null): FileRow[] => {
  const some = SHARPNESS.filter(q => streams.some(s => groupOf(s) === q));
  return some
    .filter(q => !only || q === only)
    .flatMap(q => {
      const files = streams.filter(s => groupOf(s) === q).sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended) || (b.seeders || 0) - (a.seeders || 0));
      return [...(only || some.length < 2 ? [] : [{head: groupName(q), count: files.length}]), ...files.map(file => ({file}))];
    });
};
/** The words that pick one sharpness. */
export const sharpWords = (streams: Stream[]) => {
  const some = SHARPNESS.filter(q => streams.some(s => groupOf(s) === q));
  return some.length > 1 ? [{q: '', label: 'All'}, ...some.map(q => ({q: q as string, label: q === '2160p' ? '4K' : q === 'SD' ? 'Less' : q}))] : [];
};
