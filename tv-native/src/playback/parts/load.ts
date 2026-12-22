// The title and the place it was left at: asked for together, before anything plays.
import {useEffect} from 'react';
import {api, ApiError, Item, ProfileState} from '../../api';
import {resumePoint} from '../../episodeRules';
import {KEYS_WAIT_MS, readKeys, resumeOnKey} from '../keyframes';
import {NO_FILE, Session, sleep} from '../session';
import {refreshTuning, tuning} from '../tuning';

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

export const useLoad = (p: Session) => {
  const {profileId} = p;
  const {loadTry} = p.s;
  useEffect(() => {
    let live = true;
    const from = (at: number | null) => {
      if (at != null) p.resumeAt = at;
      // opened by "Play on TV": where the phone was
      if (p.remote?.position && !p.restart) p.resumeAt = p.remote.position;
    };
    const take = (item: Item) => {
      p.dur = item.duration || 0;
      p.set({item, duration: p.dur});
    };

    // The history is read before it is written: a failed read must never end in the first seconds of the
    // film written over a place an hour in. The answer the title page has just drawn counts, if it is
    // fresh and nothing was written since.
    const history = async (): Promise<ProfileState | null> => {
      const fresh = api.stateIfFresh(profileId, 30000);
      if (fresh) return fresh;
      const read = () => api.state(profileId).catch(() => null);
      const got = await read();
      if (got || !live) return got;
      await sleep(1000);
      return read();
    };

    (async () => {
      try {
        const itemP = p.stream ? null : api.item(p.id, profileId);
        itemP?.catch(() => {}); // (told where it is waited for)
        refreshTuning(); // for this start if it answers in time, else for the next
        let st = await history();
        if (!live) return;
        if (!st) {
          p.historyUnread = true;
          p.tell("Aurora couldn't read where you were, so this time it isn't kept");
          st = {progress: {}} as ProfileState;
        }
        const saved = st.progress?.[p.id];

        if (p.stream) {
          const it = itemOfStream(p);
          from(p.restart ? null : resumePoint(saved, it.duration));
          take(it);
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

        // A resume lands on a picture that is whole by itself: the list of those is asked for beside the
        // item, and waited for only a moment.
        const wantKey = !p.restart && !p.remote?.position && (Number(saved?.position) || 0) > 10 && tuning().resumeOnKey;
        const keysP = wantKey || tuning().seekSnapMs > 0 ? api.keyframes(p.id).then(readKeys).catch(() => null) : null;
        keysP?.then(k => {
          if (k) p.keys = k;
        });

        const it = await (itemP as Promise<Item>);
        if (!live) return;
        if (!it.videoUrl && !it.transcodeBase) return p.set({error: NO_FILE});
        // its disk does not answer: the server's own sentence, at once
        if (it.unavailable?.message) return p.set({buffering: false, error: it.unavailable.message});
        let at = p.restart ? null : resumePoint(saved, it.duration);
        if (at != null && wantKey && keysP) {
          const keys = await Promise.race([keysP, sleep(KEYS_WAIT_MS).then(() => null)]);
          if (!live) return;
          const k = resumeOnKey(at, keys);
          console.log(`[player] resume ${at} -> ${k}${k !== at ? ' (keyframe)' : keys ? ' (no keyframe near)' : ' (no list in time)'}`);
          at = k;
        }
        from(at);
        p.startMs.meta = Date.now() - p.openedAt;
        p.steps.item = Date.now();
        take(it);
        p.addSubs(it.subtitles || []);
      } catch (e) {
        if (!live) return;
        const known = e instanceof ApiError ? e : null;
        const message = (e as Error).message;
        // No answer: the line is to blame, not the title. Refused (a children's limit, a title that is
        // gone): asking again gets the same answer.
        p.set({
          loadErr:
            !known || known.status === 0
              ? {title: 'Aurora gets no answer', detail: known?.message}
              : known.status === 403 || known.status === 404
                ? {title: message || "This title can't be opened", retry: false}
                : {title: "This title couldn't be loaded", detail: message},
        });
      }
    })();
    return () => {
      live = false;
    };
  }, [p, profileId, loadTry]);
};
