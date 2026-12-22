// "Choose together" on the TV: the small rules only its screen needs (useGroup.ts, screens/GroupPick.tsx).
// Pure. The rules every app shares are groupPick.ts.
import type {GroupCard, GroupMember, GroupSession, GroupVerdict} from './groupPick';
import {currentPick, playsHere, stepOf} from './groupPick';
import {lengthWords} from './when';

// ---------- which page ----------
export type RoomStep = 'closed' | 'lobby' | 'swipe' | 'waiting' | 'result' | 'nomatch' | 'vibe' | 'vibed' | 'thinking' | 'ai' | 'chosen';
/** `s`: null while the room opens, which already shows its lobby. `lost`: the server no longer knows it. */
export const roomStep = (s: GroupSession | null, lost: string | null): RoomStep => {
  if (lost != null) return 'closed';
  if (!s) return 'lobby';
  const step = stepOf(s);
  if (step === 'result') return currentPick(s) ? 'result' : 'nomatch';
  return step === 'ended' ? 'closed' : step;
};

// ---------- the words ----------
const names = (n: string[]): string => (n.length < 2 ? n[0] || '' : n.length > 3 ? `${n.length} people` : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);
/** "Waiting for Dana and Avi": who has not answered (`done`) or not said their mood (`vibed`). */
export const waitingFor = (s: GroupSession, key: 'done' | 'vibed'): string => {
  const left = s.members.filter(m => m.role === 'voter' && !m[key] && !m.away && m.id !== s.you?.id).map(m => m.name);
  return left.length ? `Waiting for ${names(left)}` : 'Almost there';
};
/** "Film, 2021, 1 h 48 min" */
export const cardFacts = (c: GroupCard): string => [c.type === 'show' ? 'Show' : 'Film', c.year, c.runtime && c.type !== 'show' ? lengthWords(c.runtime * 60) : null].filter(Boolean).join(', ');
/** Why this one stands first. */
export const pickSays = (p: {everyone: boolean; of: number; why: string}): string => (p.everyone && p.of > 1 ? (p.of === 2 ? 'You both said yes' : `All ${p.of} of you said yes`) : p.why);
/** The first two got the very same answers, and it was not a clean yes. */
export const isTie = (r: NonNullable<GroupSession['result']>): boolean => {
  const [a, b] = r.picks;
  return r.index === 0 && !!b && !a.everyone && (['yes', 'maybe', 'no', 'missing'] as const).every(k => (a[k] || 0) === (b[k] || 0));
};
/** How far a person is, 0 to 1. */
export const shareOf = (s: GroupSession, m: GroupMember): number =>
  s.phase === 'vibe' || s.phase === 'thinking' ? (m.vibed ? 1 : 0) : s.phase !== 'swiping' ? 0 : m.done ? 1 : (m.answered || 0) / Math.max(1, s.deck.length);

/** The remote on a card: the way it is thrown is the answer (OK is a yes too, UP leads to the buttons). */
export const verdictForKey = (eventType: string): GroupVerdict | null => (eventType === 'right' ? 'yes' : eventType === 'left' ? 'no' : eventType === 'down' ? 'maybe' : null);

// ---------- this box's answers, before the server says them back ----------
// A vote is answered {ok}, not with a session, and a slow poll that left before it landed would bring the
// card back for a moment. `local` holds key to verdict (null: taken back) until the server agrees.
export type LocalVotes = Record<string, GroupVerdict | null>;
export const mergeMine = (server: Record<string, GroupVerdict>, local: LocalVotes): Record<string, GroupVerdict> => {
  const out: Record<string, GroupVerdict> = {...server};
  for (const [k, v] of Object.entries(local)) {
    if (v) out[k] = v;
    else delete out[k];
  }
  return out;
};
/** What is still waiting for the server, once a new copy of the session is in
 *  (a card no longer in the deck — a new round — is dropped). */
export const settleLocal = (s: Pick<GroupSession, 'mine' | 'deck'>, local: LocalVotes): LocalVotes => {
  const keys = new Set(s.deck.map(c => c.key));
  const out: LocalVotes = {};
  for (const [k, v] of Object.entries(local)) if (keys.has(k) && (s.mine[k] || null) !== v) out[k] = v;
  return out;
};
export const withMine = (s: GroupSession, local: LocalVotes): GroupSession =>
  Object.keys(local).length ? {...s, mine: mergeMine(s.mine, local)} : s;

/** Undo: the last card this box answered that still has an answer. */
export const undoTarget = (history: string[], mine: Record<string, GroupVerdict>): {key: string | null; history: string[]} => {
  const h = [...history];
  while (h.length) {
    const key = h.pop()!;
    if (mine[key]) return {key, history: h};
  }
  return {key: null, history: h};
};

/** "Let Aurora choose" on the phone: a seat is full once its mood is in. */
export const vibeSeat = (m: GroupMember): GroupMember => ({...m, done: !!m.vibed, answered: m.vibed ? 1 : 0});

// ---------- Play ----------
/** groupPickApi.playTarget's answer, turned into the screen the TV opens. */
type PlayTarget = {kind: 'library'; id: string; type: 'movie' | 'show'} | {kind: 'discover'; imdbId: string; type: 'movie' | 'show'} | null;
type DetailItem = {id: string; type: 'movie' | 'show'; title: string; year?: number; cover?: string | null; poster?: string | null; backdrop?: string | null; genres?: string[]; imdbId?: string; source: 'stream' | 'downloaded'};
type PlayRoute = {screen: 'Player'; params: {id: string; title: string}} | {screen: 'Detail'; params: {item: DetailItem}} | null;
export const routeFor = (target: PlayTarget, card: GroupCard): PlayRoute => {
  if (!target) return null;
  // a library film: straight into the player (the player fetches /api/item)
  if (target.kind === 'library' && target.type === 'movie') return {screen: 'Player', params: {id: target.id, title: card.title}};
  const common = {
    type: target.type,
    title: card.title,
    year: card.year || undefined,
    backdrop: card.backdrop || null,
    genres: card.genres,
  };
  // a library series: its page (which episode is the page's question)
  if (target.kind === 'library') return {screen: 'Detail', params: {item: {...common, id: target.id, cover: card.poster || null, imdbId: card.imdbId, source: 'downloaded'}}};
  // a catalogue title: its page, as the catalogue opens it (it saves the copy)
  return {screen: 'Detail', params: {item: {...common, id: target.imdbId, imdbId: target.imdbId, poster: card.poster || null, source: 'stream'}}};
};

/** Which chosen session this is — so the TV starts it once, not on every copy. */
export const chosenKey = (s: GroupSession): string | null =>
  s.phase === 'chosen' && s.chosen ? `${s.code}:${s.round}:${s.chosen.key}` : null;
/** The chosen title to start on this box now, or null (not chosen / not here / already started). */
export const autoStart = (s: GroupSession, pressedKey: string | null, startedFor: string | null): GroupCard | null => {
  const key = chosenKey(s);
  if (!key || key === startedFor || !s.chosen) return null;
  const pressedHere = !!pressedKey && pressedKey === s.chosen.key;
  return playsHere(s, pressedHere) ? s.chosen.card : null;
};

/** Is this box in a room that is still going? */
export const sessionLive = (s: GroupSession | null, lost: string | null): boolean => !!s && lost == null && s.phase !== 'chosen' && s.phase !== 'ended';
