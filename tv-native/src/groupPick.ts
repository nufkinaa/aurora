// "What do we watch tonight?" on the TV and the phone app — the PURE half:
// every word the apps print, the shape of a session, and the small rules
// the screens share (which step a member is on, the time left, a card's
// line, the address the QR code holds). No React Native, no network:
// groupPickApi.ts does the talking, screens/GroupPick.tsx (TV) and
// phone/screens/GroupPick.tsx draw.
//
// The website says the same words: public/js/groupwords.js is this table to
// the letter (__tests__/logic/group-pick.test.ts holds the two together).
// The server's rules and why: src/lib/grouppick.js, src/media/groupdeck.js.

import type {HeroItem} from './api';

export type GroupVerdict = 'yes' | 'maybe' | 'no';
type GroupPhase = 'lobby' | 'swiping' | 'vibe' | 'thinking' | 'ai' | 'result' | 'chosen' | 'ended';
export type GroupRole = 'voter' | 'screen';
export type GroupSettings = {kind: 'movie' | 'show' | 'both'; mood: string; length: string; limitSec: number};
export type GroupCard = {
  key: string;
  id?: string; // a library title: plays from disk
  imdbId?: string; // a catalogue title: opens its title page
  type: 'movie' | 'show';
  title: string;
  year?: number | null;
  poster?: string | null;
  backdrop?: string | null;
  genres?: string[];
  runtime?: number; // minutes (a series: one episode)
  rating?: number;
  line?: string;
  lib: boolean;
  groupFit?: number;
  seenBy?: string[]; // names
  addedBy?: string; // a name
};
export type GroupMember = {
  id: string;
  profileId: string;
  name: string;
  label?: string; // "Dana (TV)" — when one profile votes on two devices (the server's)
  on?: string; // "TV" / "phone" / "browser 2" — the same, the device word alone
  avatar?: string | null;
  avatarImage?: string | null;
  color?: string | null;
  role: GroupRole;
  app: 'tv' | 'phone' | 'web';
  host: boolean;
  away: boolean;
  answered: number;
  done: boolean;
  vibed?: boolean; // "Let Aurora pick": this seat has said its vibe this round
};
type GroupPick = {
  key: string;
  why: string;
  yes: number;
  maybe: number;
  no: number;
  missing: number;
  of: number;
  everyone: boolean;
  card: GroupCard;
};
export type GroupSession = {
  code: string;
  rev: number;
  phase: GroupPhase;
  round: number;
  now: number; // the server's clock as it answered
  createdAt: number;
  expiresAt: number;
  settings: GroupSettings;
  host: {id: string; name: string; profileId: string} | null;
  you: {id: string; profileId: string; role: GroupRole; host: boolean} | null;
  members: GroupMember[];
  voters: number;
  added: {key: string; title: string; by: string; poster?: string | null}[];
  deck: GroupCard[];
  mine: Record<string, GroupVerdict>;
  deadline: number | null;
  limitSec: number;
  notice?: string; // the deal's plain word: the titles none of the room has seen ran short
  result?: {method: 'everyone' | 'best' | 'none'; index: number; at: number; why: 'done' | 'time' | 'host'; picks: GroupPick[]};
  chosen?: {key: string; by: string; card: GroupCard} | null;
  ended?: {reason: string};
  // "Let Aurora pick" (phases vibe, thinking, ai)
  ai?: {
    round: number;
    mine: {moods: string[]; text: string; given: boolean} | null; // this seat's vibe (said, or the last one to start from)
    vibed: number;
    of: number;
    asking: boolean;
    source?: 'ai' | 'fallback' | 'none';
    note?: string; // the plain word: the AI did not answer (the picks are Aurora's own), or nothing fits
    picks?: GroupAiPick[];
  };
};
type GroupAiPick = {key: string; why: string; for: string[]; card: GroupCard};
type GroupVibe = {id: string; label: string};
export type GroupOptions = {
  moods: {id: string; label: string}[];
  lengths: {id: string; label: string}[];
  kinds: {id: 'movie' | 'show' | 'both'; label: string}[];
  limits: number[];
  vibes?: GroupVibe[]; // "Let Aurora pick": the vibe chips, in order
  ai?: boolean; // the AI is there on this server (off: the option is not offered)
};
export type GroupSearchHit = {key: string; id?: string; imdbId?: string; type: 'movie' | 'show'; title: string; year?: number | null; poster?: string | null; lib: boolean; inDeck: boolean};

// ---------- the words (the website's groupwords.js, to the letter) ----------
export const WORDS = {
  waiting: 'Waiting for people to join…',
  play: 'Play',
  playOnTv: 'Play on the TV',
  playOnScreen: 'Play on the big screen',
} as const;

// ---------- the rules the screens share ----------
const pad2 = (n: number) => String(n).padStart(2, '0');

/** "2:31 left" · "0:05 left" · "Time's up" — from the server's deadline and clock. */
export const timeLeft = (s: Pick<GroupSession, 'deadline' | 'now'>, sinceMs = 0): string => {
  if (!s.deadline) return '';
  const left = Math.max(0, Math.round((s.deadline - s.now - sinceMs) / 1000));
  if (left <= 0) return "Time's up";
  return `${Math.floor(left / 60)}:${pad2(left % 60)} left`;
};
/** Seconds left (0 when up), for a countdown bar. */
export const secondsLeft = (s: Pick<GroupSession, 'deadline' | 'now'>, sinceMs = 0): number =>
  s.deadline ? Math.max(0, Math.round((s.deadline - s.now - sinceMs) / 1000)) : 0;

/** A seat's name: "Dana", or "Dana (TV)" / "Dana (phone)" when one profile votes on two devices. */
export const seatName = (m: Pick<GroupMember, 'name' | 'label'> | null | undefined): string => (m && (m.label || m.name)) || '';
/** "3 people are in" · "Dana is in" — the lobby's count, one name per voting seat. */
export const joinedLine = (s: Pick<GroupSession, 'members'>): string => {
  const names: string[] = [];
  for (const m of s.members) if (m.role === 'voter' && !names.includes(seatName(m))) names.push(seatName(m));
  if (!names.length) return WORDS.waiting;
  if (names.length === 1) return `${names[0]} is in`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are in`;
  return `${names.length} people are in`;
};
/** One seat per voting device (its `on` says which: "TV", "phone"); the room's screen only
 *  when its person is not voting on another device (the person, not the TV). */
export const peopleOf = (s: Pick<GroupSession, 'members'>): GroupMember[] => {
  const votes = new Set(s.members.filter(m => m.role === 'voter').map(m => m.profileId));
  const out: GroupMember[] = [];
  for (const m of s.members) {
    if (m.role === 'screen' && (votes.has(m.profileId) || out.some(o => o.profileId === m.profileId))) continue;
    out.push(m);
  }
  return out;
};

/** What to look for: the settings of the room, in the order they are asked. */
export const WISH: {key: 'kind' | 'mood' | 'length'; list: 'kinds' | 'moods' | 'lengths'; title: string}[] = [
  {key: 'kind', list: 'kinds', title: 'Movies or shows'},
  {key: 'mood', list: 'moods', title: 'Mood'},
  {key: 'length', list: 'lengths', title: 'Length'},
];
export const wishWord = (key: string, o?: {id: string; label: string}) => (!o ? '' : key === 'mood' && o.id === 'any' ? 'Any mood' : o.label);

/** A card as the rest of the app knows a title. */
export const asItem = (c: GroupCard) => ({id: c.id || c.imdbId || c.key, imdbId: c.imdbId, title: c.title, type: c.type, year: c.year || undefined, poster: c.poster || null, backdrop: c.backdrop || null}) as HeroItem;

/** "2021 · 1h 48m · Comedy" — a card's small line. */
export const cardMeta = (c: Pick<GroupCard, 'year' | 'runtime' | 'genres' | 'type'>): string => {
  const parts: string[] = [];
  if (c.year) parts.push(String(c.year));
  if (c.runtime) {
    const h = Math.floor(c.runtime / 60);
    const m = c.runtime % 60;
    parts.push(c.type === 'show' ? `${c.runtime} min episodes` : h ? `${h}h${m ? ` ${m}m` : ''}` : `${m} min`);
  } else if (c.type === 'show') parts.push('Show');
  if (c.genres && c.genres.length) parts.push(c.genres.slice(0, 2).join(' · '));
  return parts.join(' · ');
};
/** "Dana has seen it" · "Dana and Avi have seen it" */
export const seenLine = (names?: string[]): string => {
  const n = (names || []).filter(Boolean);
  if (!n.length) return '';
  if (n.length === 1) return `${n[0]} has seen it`;
  if (n.length === 2) return `${n[0]} and ${n[1]} have seen it`;
  return `${n.length} of you have seen it`;
};
export const addedLine = (name?: string): string => (name ? `Added by ${name}` : '');

/** The cards this member has not answered yet, in deck order. */
export const unanswered = (s: Pick<GroupSession, 'deck' | 'mine'>): GroupCard[] => s.deck.filter(c => !s.mine[c.key]);

// Which step a member is on — what their screen shows.
//   lobby     waiting to start (the host sees the choices and Start)
//   swipe     cards left to answer
//   waiting   all answered, the others are still at it (or: a screen)
//   result    the pick (or "no match")
//   vibe      "Let Aurora pick": this seat says its vibe
//   vibed     said (or: a screen) — waiting for the others
//   thinking  the AI is picking
//   ai        the AI's picks, together
//   chosen    someone pressed Play
//   ended     over (the reason)
type GroupStep = 'lobby' | 'swipe' | 'waiting' | 'result' | 'vibe' | 'vibed' | 'thinking' | 'ai' | 'chosen' | 'ended';
export const stepOf = (s: GroupSession): GroupStep => {
  if (s.phase === 'ended') return 'ended';
  if (s.phase === 'chosen') return 'chosen';
  if (s.phase === 'result') return 'result';
  if (s.phase === 'lobby') return 'lobby';
  if (s.phase === 'vibe') return s.you && s.you.role === 'voter' && !(s.ai && s.ai.mine && s.ai.mine.given) ? 'vibe' : 'vibed';
  if (s.phase === 'thinking') return 'thinking';
  if (s.phase === 'ai') return 'ai';
  if (s.you && s.you.role === 'voter' && unanswered(s).length) return 'swipe';
  return 'waiting';
};
/** The pick on screen now (null: nothing got a yes). */
export const currentPick = (s: GroupSession): GroupPick | null => {
  const r = s.result;
  if (!r || !r.picks.length) return null;
  return r.picks[Math.min(Math.max(0, r.index), r.picks.length - 1)] || null;
};
export const hasNextPick = (s: GroupSession): boolean => !!s.result && s.result.index + 1 < s.result.picks.length;

/** The room's big screen, if there is one (a TV first): Play on a phone starts it THERE. */
export const screenOf = (s: Pick<GroupSession, 'members'>): GroupMember | null =>
  s.members.find(m => m.role === 'screen' && m.app === 'tv' && !m.away) || s.members.find(m => m.role === 'screen' && !m.away) || null;
/** The Play button's words for this member: here, or on the room's screen. */
export const playLabel = (s: GroupSession): string => {
  if (!s.you || s.you.role === 'screen') return WORDS.play;
  const scr = screenOf(s);
  return !scr ? WORDS.play : scr.app === 'tv' ? WORDS.playOnTv : WORDS.playOnScreen;
};
/** Does this device start the film when the pick is chosen? The screen does; with no screen, whoever pressed Play. */
export const playsHere = (s: GroupSession, pressedHere: boolean): boolean => {
  if (s.you && s.you.role === 'screen') return true;
  return pressedHere && !screenOf(s);
};

/** What the QR code holds: the website's join page for this code. */
export const joinUrl = (base: string, code: string): string => `${String(base || '').replace(/\/+$/, '')}/#/group/${encodeURIComponent(code)}`;
/** A typed code, tidied: four letters and numbers, upper case (no I, O, 0, 1). */
export const tidyCode = (raw: string): string => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
export const codeOk = (code: string): boolean => /^[ABCDEFGHJKLMNPQRSTUVWXYZ2-9]{4}$/.test(code);

/** A newer session replaces the one on screen; an older answer (a slow poll) never does. */
export const newer = (had: GroupSession | null, next: GroupSession | null): boolean =>
  !!next && (!had || had.code !== next.code || next.rev >= had.rev);

// ---------- let Aurora pick (2026-11-29) ----------
/** "Dana" · "Dana and Avi" · "Dana, Avi and Ben" */
const namesLine = (names?: string[]): string => {
  const n = [...new Set((names || []).filter(Boolean))];
  if (n.length <= 1) return n[0] || '';
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};
/** "For Dana and Avi" — who an AI pick suits. */
export const forLine = (names?: string[]): string => {
  const n = namesLine(names);
  return n ? `For ${n}` : '';
};
/** A vibe chip pressed: on (at most three, the oldest goes), or off again. */
export const toggleVibe = (list: string[], id: string, max = 3): string[] => {
  if (list.includes(id)) return list.filter(x => x !== id);
  const next = [...list, id];
  return next.length > max ? next.slice(next.length - max) : next;
};
