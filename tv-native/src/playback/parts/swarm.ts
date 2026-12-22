// A film played while it is still being fetched: it is handed to the player once it has bytes to give,
// and a place not fetched yet is asked for before the film jumps there.
import {useEffect} from 'react';
import {api, assetUrl, mediaHeaders} from '../../api';
import {deadSource} from '../../playerRules';
import {showToast} from '../../toast';
import {fmt, Session, Shown} from '../session';

const GATE_MS = 45000; // handed over late is always better than never
const REGION_MS = 60000;

export const addSwarm = (p: Session) => {
  let bytes = 0;
  let asking: AbortController | null = null;
  // Reading at the guessed place turns the fetching towards it, and answers only once those bytes are
  // there. Asking the player alone would run into its short timeouts.
  p.fetchRegion = async sec => {
    if (!p.stream || !p.dur) return;
    const url = assetUrl(p.stream.videoUrl) as string;
    asking?.abort();
    const ctrl = new AbortController();
    asking = ctrl;
    const off = setTimeout(() => ctrl.abort(), REGION_MS);
    const read = (range: string) => fetch(url, {headers: {Range: `bytes=${range}`, ...mediaHeaders()}, signal: ctrl.signal});
    try {
      if (!bytes) {
        const head = await read('0-1');
        bytes = parseInt((head.headers.get('Content-Range') || '').split('/')[1], 10) || 0;
      }
      if (!bytes) return;
      const from = Math.max(0, Math.min(bytes - 1, Math.floor((sec / p.dur) * bytes)));
      await (await read(`${from}-${Math.min(bytes - 1, from + 2 * 1024 * 1024)}`)).arrayBuffer();
    } catch {
      // given up for a newer place, or too slow: the player tries by itself
    } finally {
      clearTimeout(off);
    }
  };
};

export const useSwarm = (p: Session) => {
  useEffect(() => {
    const stream = p.stream;
    if (!stream) return;
    let live = true;
    let done = false;
    const t0 = Date.now();
    const open = (why: string) => {
      if (done || !live) return;
      done = true;
      console.log(`[player] torrent ready-gate opened (${why})`);
      p.set({gateOpen: true});
    };
    // The first request is also what makes the server begin; two bytes back is the honest "it plays".
    fetch(assetUrl(stream.videoUrl) as string, {headers: {Range: 'bytes=0-1', ...mediaHeaders()}})
      .then(r => {
        if (r.ok) open('bytes');
      })
      .catch(() => {});
    // (on its own: a status that never answers must not hold the gate shut)
    const late = setTimeout(() => open('timeout'), GATE_MS);
    let inFlight = false;
    const poll = setInterval(async () => {
      if (!live || inFlight) return;
      inFlight = true;
      try {
        const s = await api.torrentStatus(stream.infoHash);
        if (!live) return;
        if (!done || p.s.buffering) p.set({swarm: {peers: s.peers, downloadSpeed: s.downloadSpeed, progress: s.progress}});
        // it will never come: the next one of the list, by itself
        if (!done && !p.everPlayed && stream.alts?.length && deadSource({elapsedMs: Date.now() - t0, peers: s.peers, progress: s.progress})) {
          const [next, ...rest] = stream.alts;
          if (next && next.id !== stream.id) {
            live = false;
            console.log(`[player] nobody is sharing ${stream.infoHash.slice(0, 8)} (peers ${s.peers}): trying ${next.infoHash.slice(0, 8)}`);
            showToast("That copy isn't available right now. Trying another one");
            p.navigation.replace('Player', {id: next.id, title: p.title, stream: {...next, alts: rest}});
            return;
          }
        }
        if (s.subtitles?.length) p.addSubs(s.subtitles);
        // (one the server has whole already reports nobody sharing it, and still plays)
        if (s.ready && (s.peers > 0 || s.progress > 0)) open('ready+data');
        else if (s.ready && Date.now() - t0 > 20000) open('ready+timeout');
      } catch {
      } finally {
        inFlight = false;
      }
    }, 1500);
    return () => {
      live = false;
      clearTimeout(late);
      clearInterval(poll);
    };
  }, [p]);
};

const speed = (bytesPerSec: number) => {
  const mb = bytesPerSec / 1024 / 1024;
  return mb >= 1 ? `${mb.toFixed(1)} MB/s` : `${Math.round(bytesPerSec / 1024)} KB/s`;
};

/** What the wait for such a film says: a line, and one under it. */
export const swarmNow = (p: Session) =>
  swarmWords({swarm: p.s.swarm, seekWait: p.s.seekWait, ahead: Math.max(0, Math.round(p.buf - p.cur)), everPlayed: p.everPlayed, waitedMs: Date.now() - p.openedAt});
export const swarmWords = (o: {swarm: Shown['swarm']; seekWait: Shown['seekWait']; ahead: number; everPlayed: boolean; waitedMs: number}): {title: string; sub: string} => {
  if (!o.everPlayed && o.waitedMs > 60000) return {title: 'Still trying', sub: 'Another version may start faster'};
  const facts = [
    o.swarm && o.swarm.downloadSpeed > 30000 ? speed(o.swarm.downloadSpeed) : '',
    o.ahead > 0 ? `${o.ahead} s ready` : '',
    o.seekWait ? `going to ${fmt(o.seekWait.target)}` : '',
  ];
  return {title: o.seekWait ? 'Getting that part' : o.everPlayed ? 'Loading' : 'Getting it ready', sub: facts.filter(Boolean).join(', ')};
};
