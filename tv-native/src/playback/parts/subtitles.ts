// Subtitles: which ones are on, their lines and their timing. One comes on by itself, by the person's own
// choice, and goes on following the list until they choose by hand, because the list keeps growing after
// the start: the providers, a stream's own files, one the server makes.
import {useEffect, useRef} from 'react';
import {api} from '../../api';
import {langCode, langOf, pickOf} from '../../lang';
import {again} from '../../again';
import {noAnswer} from '../../authFlow';
import {profilePick, rememberPick} from '../../navSection';
import {onMessage} from '../../realtime';
import {subForLang} from '../../remote/playItem';
import {savePrefs} from '../../storage';
import {trail} from '../../trail';
import {loadCues} from '../cueFile';
import type {Cue} from '../cues';
import {
  aiPending,
  endWords,
  mergeSubInfo,
  ORIGINAL_TIMING,
  RELOADED,
  reloadAfterSync,
  reloadDue,
  resyncBody,
  resyncMode,
  runResync,
  servedShift,
  syncPlan,
  takesServerTiming,
} from '../resync';
import {Session, sleep, Track} from '../session';
import {fileOf} from './label';
import {delaysForItem, loadDelays, oversForItem, roundDelay, saveDelay} from '../subDelay';
import {autoPick, buildTracks, followPick, hasLang, langName} from '../subTracks';

const SLOW_FILE_MS = 4000;
const SAID_MS = 6000;
// A server that starts again, a line that was away: the film rides that out, and so do its subtitles.
const ASK_AGAIN_MS = [2000, 4000, 8000, 16000];
const AWAY = /^50[234]$/;
// (subtitles whose lines stay in memory: what somebody compares, or switches off and on)
const KEPT = 3;

export const trackOn = (p: Session): Track | null => p.s.tracks.find(t => t.key === p.s.subKey) || null;

export const addSubtitles = (p: Session) => {
  const put = (subs: Session['s']['subs']) => {
    if (subs !== p.s.subs) p.set({subs, tracks: buildTracks(subs)});
  };
  p.addSubs = list => {
    const have = new Set(p.s.subs.map(t => t.url));
    const fresh = (list || []).filter(t => t && t.url && !have.has(t.url));
    if (!p.gone && fresh.length) put([...p.s.subs, ...fresh]);
  };
  p.learnSubs = fresh => put(mergeSubInfo(p.s.subs, fresh));

  // By hand: nothing chooses for them after this. "Off" and a language of ours go with the person to the
  // next film; another language is for this one only.
  p.pickSub = t => {
    p.subHand = true;
    p.subWas = t?.key || p.s.subKey || p.subWas;
    p.set({subKey: t ? t.key : null});
    const pick = pickOf(t);
    if (!pick) return;
    const prefs = {...p.s.prefs, lastSubLang: pick === 'off' ? null : pick, lastSubLabel: null, lastSubSet: true, lastSubProfile: p.profileId};
    p.set({prefs});
    savePrefs(prefs);
    rememberPick(p.profileId, 'subPick', pick);
  };

  // Seconds, later is positive, kept for this title and file (0 forgets it).
  p.setDelay = (url, sec) => {
    const v = roundDelay(sec);
    p.set({delays: {...p.s.delays, [url]: v}});
    saveDelay(p.id, url, v, servedShift(p.s.subs.find(t => t.url === url)));
  };

  let said: ReturnType<typeof setTimeout> | null = null;
  const say = (text: string | null, done = false) => {
    if (said) clearTimeout(said);
    if (p.gone) return;
    p.set({timing: text ? {text, done} : null});
    if (done) said = setTimeout(() => !p.gone && p.set({timing: null}), SAID_MS);
  };
  // One reload for one change: the end of a match here and the server's word of it come a second apart,
  // in either order.
  let last: {url: string; at: number} | null = null;
  p.reloadCues = (url, force = false) => {
    if (url !== trackOn(p)?.url) return; // another one is on by now
    const now = Date.now();
    if (!force && !reloadDue(last, url, now)) return;
    last = {url, at: now};
    p.set({cueLoad: p.s.cueLoad + 1});
  };
  const bodyOf = (url: string) => resyncBody(fileOf(p), url, p.s.item?.audioTracks, p.s.audioIdx);
  const loadAgain = (url: string) => {
    p.setDelay(url, 0);
    p.reloadCues(url, true);
    say(RELOADED, true);
  };

  // The server listens to the film and lines the subtitle up with what is said, for every device. It
  // works on when the player is left. Its timing takes the place of the person's own nudge.
  p.matchSubs = () => {
    const url = trackOn(p)?.url;
    if (!url) return;
    if (resyncMode({isTorrent: p.isTorrent, url}) !== 'audio') return loadAgain(url);
    if (p.matching) return;
    p.matching = true;
    say('Listening to the sound…');
    runResync(
      {start: api.subtitleResync, status: api.subtitleResyncStatus, sleep, now: Date.now, live: () => !p.gone, onProgress: line => say(line)},
      bodyOf(url),
    ).then(o => {
      p.matching = false;
      if (p.gone) return;
      console.log(`[player] resync: ${o.kind}${'words' in o ? ` (${o.words})` : ''}`);
      if (o.kind === 'old-server') return loadAgain(url);
      if (takesServerTiming(o)) {
        const timing = {verdict: o.kind === 'applied' ? 'moved' : o.kind, by: 'audio', words: endWords(o), resync: true};
        put(p.s.subs.map(t => (t.url === url ? {...t, timing} : t)));
        p.setDelay(url, 0);
        p.reloadCues(url);
      }
      say(endWords(o), true);
    });
  };
  p.unmatchSubs = () => {
    const url = trackOn(p)?.url;
    if (!url || resyncMode({isTorrent: p.isTorrent, url}) !== 'audio') return;
    api
      .subtitleResyncUndo(bodyOf(url))
      .then(() => {
        if (p.gone) return;
        put(p.s.subs.map(t => (t.url === url ? {...t, timing: ORIGINAL_TIMING} : t)));
        p.setDelay(url, 0);
        p.reloadCues(url, true);
        say("Back to the file's own timing", true);
      })
      .catch(() => say("Aurora didn't answer. Nothing changed", true));
  };
};

export const useSubtitles = (p: Session) => {
  const {profileId} = p;
  const {item, tracks, prefs, prefsLoaded, subKey, badSubs, cueLoad} = p.s;
  // files that came on by themselves and could not be loaded: passed over from then on
  const bad = useRef(new Set<string>());
  const decided = useRef(false);

  useEffect(() => {
    trail('play', {e: 'subtitles', v: subKey || 'off'});
  }, [subKey]);

  useEffect(() => {
    if (p.subHand || !prefsLoaded || !tracks.length) return;
    const usable = tracks.filter(t => !bad.current.has(t.url));
    const pick = autoPick(usable, prefs, profileId, profilePick(profileId, 'subPick'));
    const pickKey = pick.index >= 0 ? usable[pick.index].key : null;
    const cur = p.s.subKey;
    const first = !decided.current;
    decided.current = true;
    const step = followPick({first, cur, curUsable: !!cur && usable.some(t => t.key === cur), pickKey});
    if (first) console.log(`[player] ${tracks.length} track(s): ${tracks.map(t => t.key).join(' | ')} -> ${pickKey || 'off'} (${pick.why})`);
    if (!step.change) return;
    p.set({subKey: step.key});
    // a language that was waited for says so; a better file of the same language does not
    const was = cur ? tracks.find(t => t.key === cur) : null;
    const now = pick.index >= 0 ? usable[pick.index] : null;
    if (step.announce && now && langOf(was || {}) !== langOf(now)) {
      const name = langName(now.lang) || langName(langOf(now));
      p.tell(name ? `${name} subtitles are here` : 'Subtitles are here');
    }
  }, [p, tracks, prefsLoaded, prefs.subsDefault, prefs.subLang, prefs.lastSubSet, prefs.lastSubLang, profileId, badSubs]); // eslint-disable-line react-hooks/exhaustive-deps

  // The phone that opened this film said which language: the first of it, once there is one. A player
  // made anew says which file (a track need not name its language).
  const asked = useRef(p.remote?.subKey || p.remote?.subLang || null);
  useEffect(() => {
    const want = p.subHand ? null : asked.current; // (somebody chose here since)
    const t = want && want !== 'off' ? tracks.find(x => x.key === want) || (want === p.remote?.subKey ? null : subForLang(tracks, want)) : null;
    if (!want || (want !== 'off' && !t)) return;
    asked.current = null;
    p.subHand = true;
    p.set({subKey: t ? t.key : null});
  }, [p, tracks]);

  // The person's language is not here: the server looks for one, keeps it beside the film for everyone,
  // and it comes on when it lands.
  const fetched = useRef(false);
  useEffect(() => {
    if (p.stream || !item || !prefsLoaded || fetched.current || !prefs.subsDefault) return;
    const want = langCode(prefs.subLang);
    if (!want || hasLang(item.subtitles, want)) return;
    fetched.current = decided.current = true; // (what lands now was waited for, and says so)
    api
      .subtitlesFetch(fileOf(p), want)
      .catch(async e => {
        // (it looks for seconds, and the line may go meanwhile: what it found stands beside the film by then)
        if (!noAnswer(e)) throw e;
        const r = await again(() => api.subtitlesFetch(fileOf(p), want), () => !p.gone);
        if (r?.tracks?.length || p.gone) return r;
        return {...r, tracks: (await api.item(fileOf(p), profileId, true, !!p.ours())).subtitles || []};
      })
      .then(r => {
        if (p.gone) return;
        const pending = aiPending(r);
        if (pending) p.tell(pending);
        p.addSubs((r?.tracks || []).map(t => ({...t, lang: t.lang || want})));
      })
      .catch(e => console.log('[player] subtitle fetch failed:', (e as Error).message));
  }, [p, item, prefsLoaded, prefs.subsDefault, prefs.subLang]);

  const url = tracks.find(t => t.key === subKey)?.url || null;
  const shown = useRef<string | null>(null);
  const kept = useRef(new Map<string, Cue[]>());
  useEffect(() => {
    // loaded anew because its timing changed, or the person asked
    const again = !!url && shown.current === url;
    shown.current = url;
    // one that was on before has its lines at once; they stay until the new ones are in, and stay when
    // those do not come
    const had = kept.current.get(url || '');
    p.set({cues: had || null});
    if (!url) return;
    let live = true;
    let here = -1; // the lines are in up to this second
    const slow = had ? null : setTimeout(() => live && here < p.time() && p.tell('Getting the subtitles ready'), SLOW_FILE_MS);
    const failed = () => {
      if (had) return again && p.tell("Aurora didn't answer. The subtitles stay as they were");
      here = Infinity;
      p.set({cues: null});
      if (!p.subHand && !bad.current.has(url)) {
        bad.current.add(url);
        p.set({badSubs: p.s.badSubs + 1}); // the next best one
      } else p.tell("These subtitles couldn't be loaded. Try another one");
    };
    let file: ReturnType<typeof loadCues>;
    let later: ReturnType<typeof setTimeout> | null = null;
    const load = (tries: number) => {
      file = loadCues(url, cueLoad, cues => {
        if (!live || had || cues[cues.length - 1].start <= here) return;
        here = cues[cues.length - 1].start;
        p.set({cues});
      });
      file.all
        .then(cues => {
          if (!live) return;
          console.log(`[player] cues loaded: ${cues.length} from ${url}${had ? ' (again)' : ''}`);
          if (!cues.length) return failed();
          here = Infinity;
          kept.current.delete(url);
          kept.current.set(url, cues);
          if (kept.current.size > KEPT) kept.current.delete(kept.current.keys().next().value!);
          p.set({cues});
        })
        .catch(e => {
          if (!live) return;
          const {message} = e as Error;
          console.log(`[player] cues failed: ${url} (${message})`);
          const answered = /^\d+$/.test(message) && (p.isTorrent || !AWAY.test(message)); // (a stream's: its provider is away, not Aurora)
          if (had || answered || tries >= ASK_AGAIN_MS.length) return failed();
          later = setTimeout(() => load(tries + 1), ASK_AGAIN_MS[tries]);
        });
    };
    load(0);
    return () => {
      live = false;
      file.stop();
      for (const t of [slow, later]) if (t) clearTimeout(t);
    };
  }, [p, url, cueLoad]);

  const over = useRef<Record<string, string>>({});
  useEffect(() => {
    loadDelays().then(map => {
      over.current = {...oversForItem(map, p.id), ...over.current};
      if (!p.gone) p.set({delays: {...delaysForItem(map, p.id), ...p.s.delays}});
    });
  }, [p]);
  // A shift puts right the lines it was chosen over. Moved by the server since, here or while nobody
  // watched, they would be that much wrong again the other way.
  const {delays} = p.s;
  useEffect(() => {
    for (const t of tracks) {
      const now = servedShift(t);
      const was = over.current[t.url] ?? now;
      if (delays[t.url] && was === now) over.current[t.url] = now;
      else delete over.current[t.url];
      if (delays[t.url] && was !== now) p.setDelay(t.url, 0);
    }
  }, [p, tracks, delays]);

  // The server lined up a subtitle of this title (a match here or on another device, its own check, or
  // back to the file's own): the title is read again, and what is on the screen only if it moved.
  useEffect(() => {
    if (p.isTorrent) return;
    return onMessage('subtitle_sync', msg => {
      if (p.gone || !syncPlan({msgId: msg.id, playingId: fileOf(p), isTorrent: p.isTorrent}).refetch) return;
      api
        .item(fileOf(p), profileId, true, !!p.ours())
        .then(it => {
          if (p.gone || !it) return;
          const known = p.s.subs;
          p.learnSubs(it.subtitles || []);
          const on = trackOn(p)?.url;
          if (on && reloadAfterSync(on, it.subtitles || [], known)) p.reloadCues(on);
        })
        .catch(e => console.log('[player] subtitle_sync: the title could not be read again:', (e as Error).message));
    });
  }, [p, profileId]);
};
