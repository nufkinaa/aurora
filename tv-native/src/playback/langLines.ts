// The subtitles of a title as the panel lists them: one line for each language, the best version of it,
// the person's own languages first. (The website's: public/js/player/choose.js.)
import {bestTrackIndex, langOf, trackRank} from '../lang';
import {langName} from './subTracks';

type Sub = {key: string; label: string; lang?: string; ai?: boolean; star?: boolean; forced?: boolean; sdh?: boolean};
export type LangLine<T extends Sub = Sub> = {code: string; name: string; tracks: T[]}; // the best one first

const OURS = ['he', 'en', 'ru'];
const NEAR = 4;

export const langLines = <T extends Sub>(tracks: T[], o: {wanted?: string | null; on?: string | null}): {near: LangLine<T>[]; far: LangLine<T>[]} => {
  const lines = new Map<string, LangLine<T>>();
  tracks.forEach((t, i) => {
    const code = langOf(t) || String(t.lang || '').trim().toLowerCase().split(/[-_]/)[0];
    const name = langName(code) || langName(t.lang) || t.label || `Subtitles ${i + 1}`;
    const line = lines.get(name) || {code, name, tracks: []};
    line.tracks.push(t);
    lines.set(name, line);
  });
  for (const l of lines.values()) {
    const best = l.tracks[bestTrackIndex(l.tracks, l.code)];
    l.tracks.sort((a, b) => Number(b === best) - Number(a === best) || trackRank(a) - trackRank(b));
  }
  const rank = (l: LangLine<T>) => (l.code === o.wanted ? 0 : l.tracks.some(t => t.key === o.on) ? 1 : OURS.includes(l.code) ? 2 : 3);
  const all = [...lines.values()].sort((a, b) => rank(a) - rank(b));
  const near = all.length <= NEAR ? all : all.filter(l => rank(l) < 3);
  return {near, far: all.filter(l => !near.includes(l))};
};

/** "0.5 s later", or that nothing was moved. */
export const delayWords = (sec: number) => (sec ? `${Math.abs(sec).toFixed(1)} s ${sec > 0 ? 'later' : 'earlier'}` : 'As it came');
