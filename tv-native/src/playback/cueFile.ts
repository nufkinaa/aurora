// A subtitle file on its way here.
import {assetUrl, mediaHeaders} from '../api';
import {Cue, parseVtt} from './cues';

// (each giving draws the player's subtitles anew)
const GIVE_MS = 1000;

/** Its lines. One inside the film is read out of the whole film the first time anybody asks, a minute for
 *  a big one, and its lines come as they are found: `some` gets those that are here, again and again. */
export const loadCues = (url: string, retry: number, some: (cues: Cue[]) => void): {all: Promise<Cue[]>; stop: () => void} => {
  // (the number keeps a short or empty answer from being served from a cache for good)
  const from = `${assetUrl(url)}${retry ? `${url.includes('?') ? '&' : '?'}retry=${retry}` : ''}`;
  if (!/^\/stream\/embedded\//.test(url)) {
    return {
      all: fetch(from, {headers: mediaHeaders()})
        .then(r => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
        .then(parseVtt),
      stop: () => {},
    };
  }
  const xhr = new XMLHttpRequest();
  const all = new Promise<Cue[]>((resolve, reject) => {
    let cues: Cue[] = [];
    let read = 0;
    let given = Date.now();
    xhr.onprogress = () => {
      if (xhr.status !== 200 || Date.now() - given < GIVE_MS) return;
      given = Date.now();
      // (up to the last time that is here: the words under it may be here by half)
      const text = xhr.responseText;
      const end = text.lastIndexOf('\n\n', text.lastIndexOf('-->'));
      if (end <= read) return;
      const more = parseVtt(text.slice(read, end));
      read = end;
      if (!more.length) return;
      const late = cues.length > 0 && more[0].start < cues[cues.length - 1].start;
      cues = cues.concat(more);
      if (late) cues.sort((x, y) => x.start - y.start || x.end - y.end);
      some(cues);
    };
    xhr.onerror = () => reject(new Error('no answer'));
    xhr.onload = () => {
      if (xhr.status !== 200) return reject(new Error(String(xhr.status)));
      resolve(parseVtt(xhr.responseText)); // (as one: its language, and a line said twice, show in the whole)
    };
    xhr.open('GET', from, true);
    for (const [k, v] of Object.entries(mediaHeaders())) xhr.setRequestHeader(k, v as string);
    xhr.send();
  });
  return {all, stop: () => xhr.abort()};
};
