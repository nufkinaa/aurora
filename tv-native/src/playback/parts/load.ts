// The title and the place it was left at: asked for together, before anything plays. What the page before
// already knew counts, so the screen can take the film's rate and its first bytes can set out at once.
import {useEffect} from 'react';
import {api, ApiError, Item, ProfileState, saidOf} from '../../api';
import {resumePoint} from '../../episodeRules';
import {serverNow} from '../../party';
import {targetOf} from '../../partySync';
import {askReads, beginAhead, dropAhead, Reads} from '../ahead';
import {KEYS_WAIT_MS, readKeys, resumeOnKey} from '../keyframes';
import {NO_FILE, Session, sleep} from '../session';
import {refreshTuning, tuning} from '../tuning';
import {dubAsked, dubFor, wayOf} from '../way';
import {askRate, placed} from './arm';
import {goneErr, itemOf, whyNot} from './gone';

// A film that is not in the library, as an item: everything after this asks nothing special of it.
const itemOfStream = (p: Session): Item => {
  const s = p.stream!;
  // the page before says "Show · S2 E10"; here the show is the name and the episode the line under it
  const ep = /^(.*?)\s+·\s+S\d+\s*E\d+$/.exec(p.title);
  return {
    id: s.id,
    type: s.type,
    title: ep ? '' : p.title,
    showTitle: ep ? ep[1] : undefined,
    transcodeBase: s.transcodeBase,
    // (the player cannot know the length of a file that is still coming)
    duration: s.duration,
    season: s.season,
    episode: s.episode,
    year: s.year ?? undefined,
  } as Item;
};

const READS_WAIT_MS = 100;
// No line, or what stands before the server answers for it while it starts.
const AWAY = [0, 502, 504];

// The file whose first bytes are worth asking for now: one that plays as it is.
const aheadOf = (p: Session, it: Item): string | null => {
  if (!tuning().headStart) return null;
  const way = wayOf(it, dubAsked(it, p.remote) ?? dubFor(p.profileId, it));
  return way.kind === 'direct' ? way.url : null;
};

export const useLoad = (p: Session) => {
  const {profileId} = p;
  const {loadTry, error} = p.s;
  // It does not play, and what was read about it may be minutes old: its file may have gone since.
  useEffect(() => {
    if (!error || p.isTorrent) return;
    let live = true;
    whyNot(p.id, profileId).then(loadErr => live && loadErr && p.set({loadErr}));
    return () => {
      live = false;
    };
  }, [p, profileId, error]);
  useEffect(() => {
    let live = true;
    p.historyUnread = false; // (read again when the title is)
    let sent: string | null = null; // the head start that is on its way
    const take = (item: Item) => {
      p.dur = item.duration || 0;
      p.set({item, duration: p.dur});
      askRate(p);
    };
    type Saved = ProfileState['progress'][string] | undefined;
    // (opened by "Play on TV": where the phone was; to watch with others: where they are by now)
    const placeOf = (saved: Saved, it?: Item) => {
      if (p.restart) return 0;
      if (p.remote?.position) return p.remote.position;
      if (p.pendingLand) return Math.min(targetOf(p.pendingLand, serverNow()), it?.duration ? it.duration - 1 : Infinity);
      return resumePoint(saved, it?.duration ?? saved?.duration) || 0;
    };

    // The history is read before it is written: a failed read must never end in the first seconds of the
    // film written over a place an hour in. The answer the title page has just drawn counts, if it is
    // fresh and nothing was written since.
    const history = async (): Promise<ProfileState | null> => {
      const fresh = api.stateIfFresh(profileId, 30000);
      if (fresh) return fresh;
      const read = () => api.state(profileId, p.id).catch(() => null);
      const got = await read();
      if (got || !live) return got;
      await sleep(1000);
      // (nobody answers at all: nor would the film, or it would begin at 0:00 when the server is back. "Try
      // again" reads all of it anew)
      return api.state(profileId).catch(e => {
        if (e instanceof ApiError && AWAY.includes(e.status)) throw e;
        return null;
      });
    };

    (async () => {
      try {
        refreshTuning(); // for this start if it answers in time, else for the next
        const savedP = history().then(st => {
          if (!st && live) {
            p.historyUnread = true;
            p.tell("Aurora couldn't read where you were, so this time it isn't kept");
          }
          return st?.progress?.[p.id];
        });
        savedP.catch(() => {}); // (heard below, unless the title itself was not to be had)

        if (p.stream) {
          const saved = await savedP;
          if (!live) return;
          const it = itemOfStream(p);
          take(it);
          placed(p, placeOf(saved, it));
          const {imdbId, season, episode, release} = p.stream;
          // (an episode is one by its numbers, whatever its record calls it)
          if (imdbId) {
            api
              .torrentSubtitles(season && episode ? 'series' : 'movie', imdbId, season, episode, release)
              .then(r => live && p.addSubs(r.subtitles || []))
              .catch(() => {});
          }
          return;
        }

        if (tuning().seekSnapMs > 0) {
          api.keyframes(p.id).then(readKeys, () => null).then(k => {
            if (k) p.keys = k;
          });
        }
        // Which bytes a start there reads, and the whole pictures around it. Asked with the place as it was
        // last known, which is nearly always the one it still is.
        const guess = placeOf(api.stateKept(profileId)?.progress?.[p.id]);
        const asked = askReads(p.id, guess);

        const it = await itemOf(p.id, profileId, !!p.partyCode);
        if (!live) return;
        if (!it.videoUrl && !it.transcodeBase) return p.set({error: NO_FILE});
        // its disk does not answer: the server's own sentence, at once
        if (it.unavailable?.message) return p.set({buffering: false, error: it.unavailable.message});
        p.steps.item = Date.now();
        take(it);
        p.addSubs(it.subtitles || []);

        const onKey = (at: number, reads: Reads | null) =>
          tuning().resumeOnKey && !p.remote?.position && !p.pendingLand ? resumeOnKey(at, reads && reads.near.map(k => k[0])) : at;
        const file = aheadOf(p, it);
        const ahead = (at: number, reads: Reads | null) => {
          const t = tuning();
          if (!file || !reads || !live || p.armed || (at > 0 && !t.resumeAtSource)) return;
          beginAhead(file, reads, at, (p.lowRam ? t.headStartLowRamMb : t.headStartMb) * 1048576);
          sent = file;
        };
        // (the bytes are this file's, and of several of one title another may have been answered with)
        const guessP = it.id === p.id ? asked : askReads(it.id, guess);
        guessP.then(reads => ahead(onKey(guess, reads), reads));
        const saved = await savedP;
        if (!live) return;
        const at = placeOf(saved, it);
        // A resume lands on a picture that is whole by itself. Waited for only a moment, or as long as the
        // screen takes to change.
        const readsP = Math.abs(at - guess) < 5 ? guessP : askReads(it.id, at);
        const moment = Promise.all([sleep(at > 0 ? KEYS_WAIT_MS : file ? READS_WAIT_MS : 0), p.rateDone]);
        const reads = await Promise.race([readsP, moment.then(() => null)]);
        if (!live) return;
        const to = onKey(at, reads);
        if (at > 0) console.log(`[player] resume ${at} -> ${to}${to !== at ? ' (keyframe)' : reads ? ' (no keyframe near)' : ' (no list in time)'}`);
        ahead(to, reads);
        p.steps.history = Date.now();
        p.startMs.meta = Date.now() - p.openedAt;
        placed(p, to);
      } catch (e) {
        if (!live) return;
        const known = e instanceof ApiError && !(e.status && AWAY.includes(e.status)) ? e : null;
        const message = (e as Error).message;
        // No answer: the line is to blame, not the title. Refused (a children's limit, a title that is
        // gone): asking again gets the same answer.
        p.set({
          loadErr:
            !known || known.status === 0
              ? {title: "Can't reach Aurora", detail: known?.message}
              : known.gone?.was
                ? goneErr(known.gone.was)
                : known.status === 403 || known.status === 404
                  ? {title: message || "This title can't be opened", retry: false}
                  : {title: "This title couldn't be loaded", detail: saidOf(known)},
        });
      }
    })();
    return () => {
      live = false;
      if (sent) dropAhead(sent);
    };
  }, [p, profileId, loadTry]);
};
