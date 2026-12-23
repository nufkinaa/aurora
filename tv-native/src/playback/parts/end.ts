// The end of a film, or of a show with nothing after it: "How was it?" in three words, who would like
// it, and what to watch next: the next film of its series, or three like it. Over the credits first; the
// whole screen when the picture has ended.
import {api, artPath, FranchiseNext, HeroItem, HouseholdPerson, How, imgSrc} from '../../api';
import {artFirst} from '../../artPrefetch';
import {entryArt, entryItem, franchiseEndStep, isImdbId, planFranchiseEnd, readFranchiseNext} from '../../franchiseRules';
import {sendTitle, titleKey} from '../../householdRecs';
import {peekMe} from '../../navSection';
import {track} from '../../usage';
import {PHONE, Session} from '../session';
import {isEpisode} from './label';
import {asleepNow, isGuest} from './next';
import {sleepsAfter} from './sleeping';

export const HOW: [How, string][] = [
  ['loved', 'Loved it'],
  ['good', 'It was good'],
  ['notforme', 'Not for me'],
];

/** A film's poster, as the last screen draws it. */
export const posterOf = (it: {poster?: string | null; cover?: string | null}) => {
  const url = it.poster || it.cover;
  return url ? imgSrc(artPath(url, 320) || url) : null;
};

export const addEnd = (p: Session) => {
  let asked = false; // what comes after was asked for
  let began = false; // the credits were reached
  let mayAsk: Promise<boolean> | null = null;
  let answered = false;
  let next: FranchiseNext | null = null;
  let nextP: Promise<void> | null = null;

  // An episode stands for its show, as the ratings and the recommendations know it. (Here and below: a
  // question that failed over the credits is asked again when the picture ends.)
  let showP: Promise<string | null> | null = null;
  const show = (id: string) => (showP ??= api.item(id, p.profileId).then(s => s.imdbId || null, () => (showP = null)));
  const key = async () => {
    const it = p.s.item;
    if (p.stream?.imdbId) return p.stream.imdbId;
    return it?.showId ? (await show(it.showId)) || it.showId : it?.imdbId || p.id;
  };
  const imdbId = async (): Promise<string | null> => {
    const k = await key();
    const it = p.s.item;
    if (isImdbId(k) || it?.showId || !it?.title) return isImdbId(k) ? k : null;
    return api.imdbFor('movie', it.title, it.year ?? null).then(r => r?.imdbId || null, () => null);
  };

  const ask = () => {
    asked = true;
    return (nextP ??= isEpisode(p)
      ? Promise.resolve()
      : imdbId()
          .then(id => (isImdbId(id) ? api.franchiseNext(id, p.profileId) : null))
          .then(r => void (next = readFranchiseNext(r)))
          .catch(() => void (nextP = null)));
  };
  const alike = async (): Promise<HeroItem[]> => {
    const id = await imdbId();
    const like = isImdbId(id) ? await api.similar(isEpisode(p) ? 'series' : 'movie', id, p.profileId).catch(() => null) : null;
    return (like?.items || []).slice(0, 3);
  };
  // What the last screen offers is asked for over the credits, with its pictures (api.ts keeps the answer):
  // there when the picture ends.
  const makeReady = async () => {
    await ask();
    if (p.gone) return;
    const shown = next ? [next.entry] : await alike();
    if (!PHONE) artFirst(shown.map(posterOf));
  };
  // Once for a title, and only one they have not rated.
  const unrated = () =>
    (mayAsk ??= api.mayAskHow(p.profileId, p.id).then(
      r => r.ask,
      () => {
        mayAsk = null;
        return false;
      },
    ));

  const plan = () =>
    next && planFranchiseEnd({next, autoplayPref: p.s.prefs.autoplayNext && !sleepsAfter(p), guest: isGuest(p), asleep: asleepNow(p)});
  const offerSeries = () => {
    const how = plan();
    if (!next || !how) return;
    // (over the credits it waits to be asked)
    p.set({series: {next, plan: how, countdown: p.s.ended ? how.countdown : null}, ...(PHONE ? null : {controls: false, panel: null})});
    if (p.s.series?.countdown != null) p.count();
  };
  const begin = async () => {
    began = true;
    makeReady();
    const [, may] = await Promise.all([ask(), unrated()]);
    if (p.gone || !began || p.s.ended) return;
    if (may && !answered) p.set({how: 'ask', skip: null, ...(PHONE ? null : {controls: false, panel: null})});
    else offerSeries();
  };

  p.endTick = () => {
    if (isEpisode(p) && (!p.nextKnown || p.s.next)) return;
    const step = franchiseEndStep({content: p.cur, duration: p.dur, creditsStart: p.credits, asked, shown: began, paused: p.s.paused || p.scrub.open});
    if (step === 'ask') ask();
    else if (step === 'show') begin();
    else if (step === 'retract') {
      began = false;
      p.stopCount();
      p.set({how: null, series: null});
    }
  };

  p.rate = async how => {
    answered = true;
    track('feat', {f: `end_rate_${how}`});
    p.set({how: null});
    api
      .sayHow(p.profileId, p.id, how)
      .then(() => api.forgetState())
      .catch(() => p.tell("That wasn't kept. Try again from its page"));
    if (how === 'loved' && !peekMe(p.profileId)?.kids) {
      const it = p.titleLike();
      const k = titleKey(it, await imdbId());
      const people = k
        ? await api.recommendPeople(p.profileId, k, isEpisode(p) ? 'show' : 'movie').then(
            r => (r.people || []).filter(x => x.state === 'ok').slice(0, 3),
            () => [] as HouseholdPerson[],
          )
        : [];
      if (p.gone) return;
      if (people.length && (began || p.s.ended)) return p.set({how: 'people', people, told: {}, ...(PHONE ? null : {controls: false, panel: null})});
    }
    p.afterHow();
  };
  const telling = new Set<string>(); // (pressed again before the answer, they would hear of it twice)
  p.tellPerson = async person => {
    if (telling.has(person.id) || p.s.told[person.id] === 'Sent') return;
    telling.add(person.id);
    const title = sendTitle(p.titleLike(), await imdbId());
    if (!title) return;
    const said = await api.recommend(p.profileId, {to: [person.id], title: title as Record<string, unknown>, note: ''}).then(
      r => (r.sent?.length ? 'Sent' : r.refused?.[0]?.line || 'Try again'),
      () => 'Try again',
    );
    telling.delete(person.id);
    if (said === 'Sent') track('feat', {f: 'hhrec-send'});
    p.set({told: {...p.s.told, [person.id]: said}});
  };
  p.afterHow = () => {
    answered = true;
    p.set({how: null});
    if (!p.s.series && !p.gone) offerSeries();
  };

  p.goSeries = byItself => {
    const card = p.s.series;
    const lib = card?.next.entry.onServer;
    if (!card || p.going) return;
    p.stopCount();
    // (on the last screen it stays with someone who has to wait for the one who leads: nothing else is there)
    const waits = p.s.ended && isGuest(p) && card.plan.primary === 'play';
    if (!waits) p.set({series: null});
    if (card.plan.primary === 'play' && lib) {
      track('feat', {f: byItself ? 'franchise_next_auto' : 'franchise_next_play'});
      const {entry} = card.next;
      return p.goNext({kind: 'library', id: lib.id, season: 0, episode: 0, name: '', label: entry.title, cover: entryArt(entry)}, byItself);
    }
    track('feat', {f: 'franchise_next_open'});
    p.going = true;
    p.save();
    p.navigation.replace('Detail', {item: entryItem(card.next.entry), ...(PHONE && card.plan.primary === 'save' ? {save: true} : {})});
  };

  // The picture has ended.
  p.filmOver = async () => {
    p.over = true;
    if (sleepsAfter(p)) return p.leave();
    if (p.s.upNext) {
      if (p.s.upNext.countdown == null) return p.set({paused: true}); // it waits to be answered
      return p.goNext(p.s.upNext.next, true);
    }
    if (p.s.next) {
      // offered once already, and the credits were chosen: offered again, now that they are over
      p.takeBackNext();
      p.set({paused: true});
      return p.offerNext();
    }
    p.set({ended: true, controls: false, panel: null, skip: null, series: null});
    const [, may] = await Promise.all([ask(), unrated()]);
    if (p.gone || !p.over) return; // (or somebody went back into it)
    if (may && !answered) p.set({how: 'ask'});
    offerSeries();
    if (next) return;
    const like = await alike();
    if (!p.gone && p.over) p.set({alike: like});
  };
};
