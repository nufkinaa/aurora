// "What do we watch tonight?" on the website — the words and the small rules
// the screen shares with the TV and the phone app. This is the apps'
// tv-native/src/groupPick.ts to the letter (its logic test holds the two
// together: words, steps and lines). screens/group.js draws.

// ---------- the words (the TV's groupPick.ts, to the letter) ----------
export const WORDS = {
  waiting: 'Waiting for people to join…',
  play: 'Play',
  playOnTv: 'Play on the TV',
  playOnScreen: 'Play on the big screen',
};

// ---------- the rules the screens share ----------
const pad2 = (n) => String(n).padStart(2, '0');

/** "2:31 left" · "0:05 left" · "Time's up" — from the server's deadline and clock. */
export const timeLeft = (s, sinceMs = 0) => {
  if (!s.deadline) return '';
  const left = Math.max(0, Math.round((s.deadline - s.now - sinceMs) / 1000));
  if (left <= 0) return "Time's up";
  return `${Math.floor(left / 60)}:${pad2(left % 60)} left`;
};
/** Seconds left (0 when up), for a countdown bar. */
export const secondsLeft = (s, sinceMs = 0) =>
  s.deadline ? Math.max(0, Math.round((s.deadline - s.now - sinceMs) / 1000)) : 0;

/** A seat's name: "Dana", or "Dana (TV)" / "Dana (phone)" when one profile votes on two devices. */
const seatName = (m) => (m && (m.label || m.name)) || '';
/** "2 of 3 done" — the voting seats that have answered every card (every voting device is a seat). */
/** "3 people are in" · "Dana is in" — the lobby's count, one name per voting seat. */
export const joinedLine = (s) => {
  const names = [];
  for (const m of s.members) if (m.role === 'voter' && !names.includes(seatName(m))) names.push(seatName(m));
  if (!names.length) return WORDS.waiting;
  if (names.length === 1) return `${names[0]} is in`;
  if (names.length === 2) return `${names[0]} and ${names[1]} are in`;
  return `${names.length} people are in`;
};
/** One seat per voting device (its `on` says which: "TV", "phone"); the room's screen only
 *  when its person is not voting on another device (the person, not the TV). */
export const peopleOf = (s) => {
  const votes = new Set(s.members.filter(m => m.role === 'voter').map(m => m.profileId));
  const out = [];
  for (const m of s.members) {
    if (m.role === 'screen' && (votes.has(m.profileId) || out.some(o => o.profileId === m.profileId))) continue;
    out.push(m);
  }
  return out;
};

/** "2021 · 1h 48m · Comedy" — a card's small line. */
export const cardMeta = (c) => {
  const parts = [];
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
export const seenLine = (names) => {
  const n = (names || []).filter(Boolean);
  if (!n.length) return '';
  if (n.length === 1) return `${n[0]} has seen it`;
  if (n.length === 2) return `${n[0]} and ${n[1]} have seen it`;
  return `${n.length} of you have seen it`;
};
export const addedLine = (name) => (name ? `Added by ${name}` : '');

/** The cards this member has not answered yet, in deck order. */
export const unanswered = (s) => s.deck.filter(c => !s.mine[c.key]);

// Which step a member is on — what their screen shows.
//   tutorial  first time here (the app decides from GroupOptions.tutorialSeen)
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
export const stepOf = (s) => {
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
export const currentPick = (s) => {
  const r = s.result;
  if (!r || !r.picks.length) return null;
  return r.picks[Math.min(Math.max(0, r.index), r.picks.length - 1)] || null;
};
export const hasNextPick = (s) => !!s.result && s.result.index + 1 < s.result.picks.length;

/** The room's big screen, if there is one (a TV first): Play on a phone starts it THERE. */
export const screenOf = (s) =>
  s.members.find(m => m.role === 'screen' && m.app === 'tv' && !m.away) || s.members.find(m => m.role === 'screen' && !m.away) || null;
/** The Play button's words for this member: here, or on the room's screen. */
export const playLabel = (s) => {
  if (!s.you || s.you.role === 'screen') return WORDS.play;
  const scr = screenOf(s);
  return !scr ? WORDS.play : scr.app === 'tv' ? WORDS.playOnTv : WORDS.playOnScreen;
};
/** Does this device start the film when the pick is chosen? The screen does; with no screen, whoever pressed Play. */
export const playsHere = (s, pressedHere) => {
  if (s.you && s.you.role === 'screen') return true;
  return pressedHere && !screenOf(s);
};

/** What the QR code holds: the website's join page for this code. */
export const joinUrl = (base, code) => `${String(base || '').replace(/\/+$/, '')}/#/group/${encodeURIComponent(code)}`;
/** The address printed under the QR code ("nufurora.com"), for typing. */
/** A typed code, tidied: four letters and numbers, upper case (no I, O, 0, 1). */
export const tidyCode = (raw) => String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);

/** A newer session replaces the one on screen; an older answer (a slow poll) never does. */
export const newer = (had, next) =>
  !!next && (!had || had.code !== next.code || next.rev >= had.rev);

// ---------- let Aurora pick (2026-11-29) ----------
/** "2 of 3 ready" — the seats that have said their vibe. */
/** "Dana" · "Dana and Avi" · "Dana, Avi and Ben" */
const namesLine = (names) => {
  const n = [...new Set((names || []).filter(Boolean))];
  if (n.length <= 1) return n[0] || '';
  return `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`;
};
/** "For Dana and Avi" — who an AI pick suits. */
export const forLine = (names) => {
  const n = namesLine(names);
  return n ? `For ${n}` : '';
};
/** A vibe chip pressed: on (at most three, the oldest goes), or off again. */
export const toggleVibe = (list, id, max = 3) => {
  if (list.includes(id)) return list.filter(x => x !== id);
  const next = [...list, id];
  return next.length > max ? next.slice(next.length - max) : next;
};
