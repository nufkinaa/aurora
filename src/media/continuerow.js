// The Continue Watching row: which of a person's play history gets a card.
// Pure over the history + a few lookups (profiles.continueWatching wires the
// real ones), so every rule is pinned by test/continuerow.test.js.
//
// elia, 2026-11-11: "continue watching should have only the latest episode of
// a series show up there" and "should not show episodes or movies the user
// has finished watching". The rules:
//
//   1. One card per series, ever. The newest-watched episode decides, whether
//      it was played from the library or as a stream. A series is known by its
//      IMDb id (a library show has it from the IMDb cache, a stream carries
//      it); a stream with no id falls back to the show's name ("Silo · S2 E3"
//      → "silo"), so it is never one card per episode, and a show seen from
//      disk and as a stream is one card.
//   2. Nothing finished. Finished = marked watched, the old > 95 %, OR in the
//      end credits: at or past the credits start the server found for that
//      file (chapters / sound / picture / the skip databases — introdetect.js,
//      skipsegments.js). With no credits time known: an episode with a minute
//      or less left, a film at 92 % or with two minutes or less left (see
//      FILM_DONE below for why 92).
//   3. Up next: when the newest episode of a series is finished, the card is
//      the next episode the person has not seen (ones already watched are
//      stepped over) — on disk, or, for a show finished in the last month,
//      the next one that has aired: pressing it fetches it. It used to jump
//      to whatever later file happened to be there, or drop the show.
//      Watching a show AGAIN steps over nothing seen long ago: finish S1 E1
//      a second time and the card is S1 E2, not the one after the last
//      episode of a year ago (elia, 2026-12-22: "the latest episode of a show
//      you watched and not the newest episode you watched some time ago").
//   3b. A peek is not watching: an episode opened for under two minutes (and
//      not a quarter of it: a cartoon can be five minutes long) does not take
//      the card from the one really being watched.
//   4. The ✕: an up-next card is hidden per (show, next episode) as before
//      (upNextDismissed); any other card's ✕ hides the whole series until
//      something of it is watched again (`hidden`, written by clearProgress) —
//      without it, taking the newest episode off brought an older one back.
//
//   5. What nobody went on with for two months leaves by itself, but the row
//      never empties that way: its newest four stay.
//
// Barely-started rows (10 s or less, not finished) count for nothing: they
// neither make a card nor claim the series.

const { titleKey: norm } = require("../lib/util");

const MAX_ITEMS = 12;
const ALWAYS = 4; // the newest few stay however long somebody was away
const LEAVES_MS = 60 * 86400e3; // the rest leave the row two months after they were last played
const STARTED_S = 10;
const PEEK_S = 120;
const PEEK_PART = 0.25;
const DAY = 86400e3;
const AGAIN_MS = 14 * DAY; // seen this long before the episode just finished: a second round
const FETCH_MS = 30 * DAY; // a next episode that is not here is offered this long

// An episode's credits are a minute or two; the old 95 % already leaves 2¼
// minutes of a 45-minute episode, so only short episodes (an 11-minute
// cartoon's last minute is its credits) need the tail rule.
const EP_DONE = 0.95;
const EP_TAIL_S = 60;
// A feature film's end credits usually run 6–10 minutes — 5–8 % of its
// runtime (a 2 h film stopped in the credits sits at ~93 %, the case elia
// saw). 92 % catches a stop in typical credits; it is a little stricter than
// the 90 % Plex and Jellyfin use, so a film stopped in its last scene stays.
// The two-minute tail is for shorts (a 15-minute film's credits are
// about a minute and a half — 90 % of it).
const FILM_DONE = 0.92;
const FILM_TAIL_S = 120;
// The tail rules count only from 80 % on.
const TAIL_FLOOR = 0.8;

// A credits time is believed when it sits in the last part of the programme:
// after 60 % of it, with no more than 20 minutes after it.
const plausibleCredits = (start, duration) =>
  Number.isFinite(start) && duration > 0 && start >= duration * 0.6 && start < duration && duration - start <= 20 * 60;

// `creditsAt`: where this file's end credits start (seconds), or null.
const isDone = (prog, { episode = false, creditsAt = null } = {}) => {
  if (!prog) return false;
  if (prog.finished) return true;
  const pos = Number(prog.position) || 0;
  const dur = Number(prog.duration) || 0;
  if (!(dur > 0) || !(pos > 0)) return false;
  if (plausibleCredits(creditsAt, dur) && pos >= creditsAt) return true;
  const share = pos / dur;
  // (the tail rule only near the end: a two-minute short half-watched has
  // under two minutes left and is anything but finished)
  const tail = share >= TAIL_FLOOR ? dur - pos : Infinity;
  if (episode) return share > EP_DONE || tail <= EP_TAIL_S;
  return share >= FILM_DONE || tail <= FILM_TAIL_S;
};

// A stream episode's play-item is titled "Silo · S2 E3" (website, TV) — the
// show's name is what is left without the episode code.
const seriesTitleOf = (meta) => {
  if (!meta) return "";
  const name = meta.showTitle
    ? String(meta.showTitle)
    : String(meta.title || "").replace(/\s*[·•|:\-–—]?\s*S\d+\s*[·.\- ]?\s*E\d+\b.*$/i, "");
  // ("Silo (2023)": the year is not part of the name — a library show's
  // title never carries it, and the two must be one series)
  return name.replace(/\s*\((19|20)\d{2}\)\s*$/, "").trim();
};

const isStreamEpisode = (meta) =>
  !!meta && meta.season != null && meta.season !== "" && meta.episode != null && meta.episode !== "";

// Series seen so far. An IMDb id matches the same id; a name matches only
// when one side has no id (two shows that share a name, both with ids — "The
// Office" US and UK — stay two series).
const seriesSet = () => {
  const ids = new Set();
  const namesNoId = new Set();
  const namesAny = new Set();
  return {
    has: ({ imdb, title }) =>
      (!!imdb && ids.has(imdb)) || (!!title && (namesNoId.has(title) || (!imdb && namesAny.has(title)))),
    add: ({ imdb, title }) => {
      if (imdb) ids.add(imdb);
      if (title) {
        namesAny.add(title);
        if (!imdb) namesNoId.add(title);
      }
    },
  };
};

// The key a ✕ files a series under, and the stamp it reads back.
const hiddenKey = ({ imdb, title }) => (imdb ? imdb : title ? `t:${title}` : null);
const hiddenAt = (hidden, { imdb, title }) =>
  Math.max((imdb && hidden && hidden[imdb]) || 0, (title && hidden && hidden[`t:${title}`]) || 0);

// One card's identity on every screen (cw-fix, 2026-11-19): the SERIES for an
// episode (so E3 turning into E4 is the same card, updated — never a second
// one beside it), the title for a film. Home's merge (public/js/homeMerge.js,
// the TV's port) and the TV's shelf pin key Continue Watching by it.
const seriesKeyOf = (ser, card, itemId) =>
  ser ? (ser.imdb ? `s:${ser.imdb}` : `s:t:${ser.title}`) : `f:${(card && card.imdbId) || itemId}`;

// The first episode after (season, episode) — or after `from.id` when that is
// one of the show's own files — that this person has not seen: the file on
// disk, or `{ away: true, season, episode, … }` for one that has aired and is
// not here (only with `offer`). `at`: when the episode before it was finished.
const nextUnfinished = (show, from, deps, { inclusive = false, at = 0, offer = false, now = Date.now() } = {}) => {
  if (!show || !show.seasons) return null;
  const files = show.seasons.flatMap((s) => s.episodes || []);
  const keyOf = (e) => `${Number(e.season)}:${Number(e.episode)}`;
  const imdb = deps.showImdb(show) || null;
  const S = Number(from.season);
  const E = Number(from.episode);
  const numbered = from.season != null && from.episode != null && Number.isFinite(S) && Number.isFinite(E);
  const own = from.id ? files.findIndex((e) => e.id === from.id) : -1;
  if (own === -1 && !numbered) return null;

  // Seen: any copy of it on disk is (a 1080p and a 4K of one episode are two
  // ids), or the title itself is, and not merely in an earlier round.
  const stale = (prog) => !prog.marked && prog.updatedAt > 0 && at > 0 && at - prog.updatedAt > AGAIN_MS;
  const seen = new Set();
  const note = (key, prog, credits) => {
    if (prog && (prog.finished || isDone(prog, { episode: true, creditsAt: credits() })) && !stale(prog)) seen.add(key);
  };
  const file = new Map(); // "s:e" -> its first file
  for (const ep of files) {
    note(keyOf(ep), deps.progressOf(ep.id), () => deps.creditsLibrary(ep.id, show.id, deps.progressOf(ep.id)));
    if (!file.has(keyOf(ep))) file.set(keyOf(ep), ep);
  }
  const card = (ep) => ({ ...ep, showId: show.id, showTitle: show.title, cover: show.cover });
  // (specials, season 0, never come "next" after a numbered season)
  const later = (e) => {
    const s = Number(e.season);
    const n = Number(e.episode);
    return (s > S && !(s === 0 && S > 0)) || (s === S && (inclusive ? n >= E : n > E));
  };

  // The show's real list, when the catalogue's answer is at hand: nothing is
  // jumped over without a word.
  const real = offer && numbered && S > 0 && deps.seasonsOf ? deps.seasonsOf(imdb) : null;
  if (real) {
    for (const e of real.filter((x) => Number(x.number) > 0).flatMap((x) => x.episodes || [])) {
      if (!later(e)) continue;
      const key = keyOf(e);
      if (!seen.has(key) && deps.progressOfTitle) note(key, deps.progressOfTitle(imdb, Number(e.season), Number(e.episode)), () => null);
      if (seen.has(key)) continue;
      if (file.has(key)) return card(file.get(key));
      if (!e.released || new Date(e.released).getTime() > now) return null; // not out yet: nothing is next
      return { away: true, season: Number(e.season), episode: Number(e.episode), title: e.title || null, imdbId: imdb, show };
    }
    // (past the end of the catalogue's list: the files below have the word)
  }

  for (let j = numbered ? 0 : own + 1; j < files.length; j++) {
    const ep = files[j];
    if (numbered && !later(ep)) continue;
    if (seen.has(keyOf(ep))) continue;
    return card(ep);
  }
  return null;
};

// One history row as Continue Watching sees it: the card it would show, and
// for an episode its series, the library show (for up next) and where up next
// counts from. Null when it makes no card at all. `keepOwned`: a streamed row
// whose title has since been downloaded resolves too (the ✕ asks, below).
const resolve = (itemId, prog, deps, { keepOwned = false } = {}) => {
  if (String(itemId).startsWith("torrent|")) {
    // Torrent streams: resolve from the stored play-item (not in the scanner).
    const meta = deps.streamMeta(itemId);
    if (!meta) return null;
    // Downloaded since: the library copy carries this history now (the
    // progress view) and its own entry renders the card — one that plays the
    // file, not the torrent.
    if (!keepOwned && deps.ownedPlayable(meta)) return null;
    const out = { card: { ...meta, progress: prog }, ser: null, show: null, from: null, creditsAt: () => null };
    if (isStreamEpisode(meta)) {
      const title = norm(seriesTitleOf(meta));
      out.ser = meta.imdbId || title ? { imdb: meta.imdbId || null, title: title || null } : { imdb: null, title: `id:${itemId}` };
      out.show = deps.libraryShowFor({ imdbId: meta.imdbId || null, title: seriesTitleOf(meta), year: meta.year || null });
      out.from = { season: meta.season, episode: meta.episode };
      // The library's show is THE series: its id and name decide, so a stream
      // titled a little differently ("Silo (2023)", a name with no IMDb id)
      // is never a second card beside the episodes on disk — unless the two
      // carry IMDb ids that disagree (two shows that share a name).
      const libImdb = out.show ? deps.showImdb(out.show) || null : null;
      if (out.show && (!meta.imdbId || !libImdb || libImdb === meta.imdbId)) {
        out.ser = { imdb: libImdb || meta.imdbId || null, title: norm(out.show.title) || out.ser.title };
      }
    }
    out.creditsAt = () => (prog ? deps.creditsStream(meta, prog) : null);
    // A server that plays no streams ("torrents": false): the card could not
    // be played. A film's goes; an episode's series keeps its place with the
    // next one on disk, as for an episode whose file is gone.
    if (deps.streamsOff && deps.streamsOff()) {
      if (!out.ser || !out.show) return null;
      return { ...out, card: null, gone: true };
    }
    return out;
  }
  const item = deps.libraryItem(itemId);
  if (!item) {
    // An episode whose file has left the disk (smart cleanup, a tidy-up, a
    // re-download under another name): its history still says which episode
    // it was (the shared title row: "tt…:S:E"), so the series keeps its place
    // and its up next — it used to drop out of the row altogether.
    const gone = deps.goneEpisode ? deps.goneEpisode(itemId) : null;
    if (!gone) return null;
    const show = deps.libraryShowFor({ imdbId: gone.imdbId, title: null, year: null });
    if (!show) return null;
    return {
      card: null,
      gone: true,
      ser: { imdb: deps.showImdb(show) || gone.imdbId, title: norm(show.title) || `lib:${show.id}` },
      show,
      from: { season: gone.season, episode: gone.episode },
      creditsAt: () => null,
    };
  }
  if (item.type === "show") return null;
  const out = { card: { ...item, progress: prog }, ser: null, show: null, from: null, creditsAt: () => null };
  if (item.showId) {
    const show = deps.show(item.showId);
    out.show = show || null;
    out.ser = {
      imdb: (show && deps.showImdb(show)) || null,
      title: norm(show ? show.title : item.showTitle) || `lib:${item.showId}`,
    };
    out.from = { id: itemId, season: item.season, episode: item.episode };
    out.creditsAt = () => (prog ? deps.creditsLibrary(itemId, item.showId, prog) : null);
  }
  return out;
};

// The series a row belongs to ({ imdb, title }), or null for a film.
const seriesFor = (itemId, deps) => {
  const e = resolve(itemId, null, deps, { keepOwned: true });
  return e ? e.ser : null;
};

// entries: [[itemId, progressRow]] — the progress VIEW (library ids filled in
// from their title rows), any order.
const pick = (entries, deps, { max = MAX_ITEMS, now = Date.now() } = {}) => {
  // Newest first; on a tie a row that still has its file goes before one
  // whose file is gone (a re-download's new id carries the same stamp).
  const isGone = (id) => !String(id).startsWith("torrent|") && !deps.libraryItem(id);
  const sorted = entries
    .slice()
    .sort((a, b) => (b[1] ? b[1].updatedAt || 0 : 0) - (a[1] ? a[1].updatedAt || 0 : 0) || isGone(a[0]) - isGone(b[0]));
  const items = [];
  const series = seriesSet();
  const films = new Set();
  const upNextDismissed = deps.upNextDismissed || {};
  const hidden = deps.hidden || {};
  const add = (card, e, itemId) => items.push({ ...card, seriesKey: seriesKeyOf(e.ser, card, itemId) });
  const known = new Map();
  const look = (id, prog) => { if (!known.has(id)) known.set(id, resolve(id, prog, deps)); return known.get(id); };
  const started = (prog) => !!prog && prog.updatedAt > 0 && (prog.finished || (prog.position || 0) > STARTED_S);
  const peek = (prog) => !prog.finished && (prog.position || 0) < Math.min(PEEK_S, prog.duration > 0 ? prog.duration * PEEK_PART : PEEK_S);
  // Something of this series that was really watched, further down the list?
  const watchedBefore = (from, ser) => {
    const mine = seriesSet();
    mine.add(ser);
    for (let j = from; j < sorted.length; j++) {
      const [id, prog] = sorted[j];
      if (!started(prog) || peek(prog)) continue;
      const e = look(id, prog);
      if (e && e.ser && mine.has(e.ser)) return true;
    }
    return false;
  };

  for (let i = 0; i < sorted.length; i++) {
    const [itemId, prog] = sorted[i];
    if (items.length >= (prog && now - (prog.updatedAt || 0) > LEAVES_MS ? Math.min(ALWAYS, max) : max)) break;
    // (barely started: neither a card nor a claim on the series; marked
    // watched and never played here — a mark keeps the stamp it found, 0 when
    // there was none: "seen elsewhere" is not being watched)
    if (!started(prog)) continue;
    const e = look(itemId, prog);
    if (!e) continue;
    const { card, ser, show, from } = e;
    // (the credits time is asked for only once the row matters)
    const done = () => !!prog.finished || isDone(prog, { episode: !!ser, creditsAt: e.creditsAt() });

    if (!ser) {
      // A film: one card per title, and none once it is finished.
      const fkey = card.imdbId || itemId;
      if (films.has(fkey)) continue;
      films.add(fkey);
      if (!done()) add(card, e, itemId);
      continue;
    }

    // An episode: the newest one decides for its whole series.
    if (series.has(ser)) continue;
    if (peek(prog) && watchedBefore(i + 1, ser)) continue;
    series.add(ser);
    // Taken off the row with ✕ after this was watched: the series stays off
    // until something of it is watched again.
    const hid = hiddenAt(hidden, ser);
    if (hid && hid >= prog.updatedAt) continue;
    const finished = done();
    if (!finished && card) {
      add(card, e, itemId);
      continue;
    }
    // Finished — or not, but its file has left the disk: the next episode not
    // yet seen (for the vanished half-watched one, that same episode first).
    const next = show ? nextUnfinished(show, from, deps, { inclusive: !finished, at: prog.updatedAt, offer: now - prog.updatedAt < FETCH_MS && !(deps.streamsOff && deps.streamsOff()), now }) : null;
    if (!next) continue;
    if (next.away) {
      // Not here: the show's page at that episode, where Play fetches it.
      const id = `stream|${next.imdbId}|${next.season}|${next.episode}`;
      if (upNextDismissed[show.id] === id) continue;
      add({
        id, source: "stream", type: "show", imdbId: next.imdbId, showId: show.id, title: show.title, showTitle: show.title,
        episodeTitle: next.title, season: next.season, episode: next.episode, year: show.year || null, cover: show.cover, backdrop: show.backdrop || null,
        progress: null, upNext: true, away: true,
      }, e, id);
      continue;
    }
    // Dismissed via the card's ✕. Keyed to the SPECIFIC next episode, so the
    // dismissal expires by itself: watch further and the candidate changes,
    // and the card comes back for the new episode.
    if (upNextDismissed[show.id] === next.id) continue;
    // (a copy of the very episode that was being watched resumes, it is not "up next")
    const same = !finished && Number(next.season) === Number(from.season) && Number(next.episode) === Number(from.episode);
    const nextProg = same ? deps.progressOf(next.id) : null;
    add(same && nextProg ? { ...next, progress: nextProg } : { ...next, progress: null, upNext: true }, e, next.id);
  }
  return items;
};

module.exports = {
  pick,
  isDone,
  seriesTitleOf,
  hiddenKey,
  seriesFor,
  norm,
  _internals: { nextUnfinished, plausibleCredits, seriesSet, hiddenAt, EP_DONE, EP_TAIL_S, FILM_DONE, FILM_TAIL_S, TAIL_FLOOR, MAX_ITEMS, PEEK_S, AGAIN_MS, FETCH_MS },
};
