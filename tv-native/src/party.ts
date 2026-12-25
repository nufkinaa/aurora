// Watch party client — the TV's copy of public/js/party.js. One party at a
// time, over the app's socket; the player drives create / join / leave /
// sendPartyState and listens for what the others did.
import AsyncStorage from '@react-native-async-storage/async-storage';
import {api, getBaseUrl, Party, PartyItem, TorrentPlayItem} from './api';
import {hurry, isOpen, onMessage, onSocketOpen, send} from './realtime';
import {ltr} from './householdRecs';
import {showToast} from './toast';
import {registerProfileCache} from './profileScope';
import {bestClock, ClockSample, clockFrom} from './partySync';

export const party: {current: Party | null; role: 'host' | 'guest' | null; me: string | null; aside: boolean; fresh: boolean} = {
  current: null,
  role: null,
  me: null, // this member's id in the party (person + device)
  aside: false, // its film stands, out of sight (sayAside)
  fresh: false, // made here from a title's page, nobody has pressed anything: it begins with this one's film
};

// This TV's id for parties: the server knows a member by person + device,
// so a dropped socket (or the app coming back) takes the same place again.
// Made once, kept while the app is installed (the site's aurora-party-device).
const DEVICE_KEY = 'aurora.party.device';
let deviceId = `tv${Math.random().toString(36).slice(2, 12)}`;
AsyncStorage.getItem(DEVICE_KEY)
  .then(v => {
    if (v && /^[\w-]{6,40}$/.test(v)) deviceId = v;
    else AsyncStorage.setItem(DEVICE_KEY, deviceId).catch(() => {});
  })
  .catch(() => {});

// ---------- the server's clock (the site's party.js: same pings, same pick) ----------
let clockOffset: number | null = null;
let samples: (ClockSample & {at: number})[] = [];
export const serverNow = () => Date.now() + (clockOffset || 0);
const clockKnown = () => clockOffset != null;
const syncClock = () => {
  for (let i = 0; i < 5; i++) setTimeout(() => send({type: 'party_ping', t0: Date.now()}), i * 250);
};
// (nearly, from the answer that brings the party; the pings make it exact)
const roughClock = (p: Party) => {
  if (p.now) clockOffset = p.now - Date.now();
  syncClock();
};
onMessage('party_pong', d => {
  const t1 = Date.now();
  const t0 = Number(d.t0);
  const now = Number(d.now);
  if (!now || !(t1 - t0 >= 0)) return;
  const one = {...clockFrom(t0, t1, now), at: t1};
  // (two that cannot both be true: this box's clock was put right in between, and the older one is over)
  samples = samples.filter(x => t1 - x.at < 60000 && Math.abs(x.offset - one.offset) <= (x.rtt + one.rtt) / 2 + 50).concat(one);
  const best = bestClock(samples);
  if (best) clockOffset = best.offset;
});
setInterval(() => {
  if (party.current) syncClock();
}, 30000);

type Listeners = {
  state: Set<(d: PartyStateMsg) => void>;
  update: Set<(p: Party) => void>;
  ended: Set<(d: {reason?: string}) => void>;
  item: Set<(d: {item: PartyItem; party: Party; moved?: boolean}) => void>;
  react: Set<(d: {emoji: string; by?: string}) => void>;
};
export type PartyStateMsg = {
  playing: boolean;
  position: number;
  at: number;
  now: number;
  kind: 'play' | 'pause' | 'seek' | 'sync' | 'wait' | 'resume';
  by?: string | null;
  self?: boolean; // our own jump, coming back as a start together
  waiting?: string[]; // a "wait": who the party is waiting for
  gaveUp?: string[]; // a "resume" that stopped waiting for these
  rejoined?: boolean; // landing after a join / a reconnect
  alone?: boolean; // back in a party with nobody else in it: this film's own place is the party's
};
const listeners: Listeners = {state: new Set(), update: new Set(), ended: new Set(), item: new Set(), react: new Set()};
export const onPartyState = (fn: (d: PartyStateMsg) => void) => (listeners.state.add(fn), () => listeners.state.delete(fn));
export const onPartyUpdate = (fn: (p: Party) => void) => (listeners.update.add(fn), () => listeners.update.delete(fn));
export const onPartyEnded = (fn: (d: {reason?: string}) => void) => (listeners.ended.add(fn), () => listeners.ended.delete(fn));
export const onPartyItem = (fn: (d: {item: PartyItem; party: Party; moved?: boolean}) => void) => (listeners.item.add(fn), () => listeners.item.delete(fn));
export const onPartyReact = (fn: (d: {emoji: string; by?: string}) => void) => (listeners.react.add(fn), () => listeners.react.delete(fn));

let pending: {code: unknown; resolve: (p: Party) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>} | null = null;
const settle = (ok: boolean, value: unknown) => {
  if (!pending) return;
  const p = pending;
  pending = null;
  clearTimeout(p.timer);
  if (ok) p.resolve(value as Party);
  else p.reject(new Error(String(value)));
};
// No line right now (the Wi-Fi, a server that has just restarted): it is tried at once, and waited for.
const line = (ms: number) =>
  new Promise<void>(done => {
    const end = () => {
      off();
      clearTimeout(t);
      done();
    };
    const off = onSocketOpen(end);
    const t = setTimeout(end, ms);
    hurry();
  });
let asks = 0;
const REPLACED = 'replaced by a newer request';
const ask = async (msg: Record<string, unknown>, waitMs: number) => {
  const mine = ++asks;
  settle(false, REPLACED);
  if (!isOpen()) await line(waitMs);
  // (another one was asked for while this one waited, or the profile was left)
  if (mine !== asks) throw new Error(REPLACED);
  return new Promise<Party>((resolve, reject) => {
    if (!isOpen()) return reject(new Error('not connected to the server'));
    pending = {code: msg.code, resolve, reject, timer: setTimeout(() => settle(false, "the server didn't answer"), 6000)};
    send(msg);
  });
};
// An answer nobody waits for any more (it came too late): out again, else the others have somebody among
// them who is not there; and they go on, also when it is the one who leads. (Left for another one before
// the answer: going into that one is going out of this.) `code`: the one gone into, none for one just made.
const answered = (p: Party, code?: string) => {
  if (pending) return void (pending.code === code && settle(true, p));
  if (!party.current) send({type: 'party_leave', handover: true});
};

/** What the others call you: the name you went in with. */
export const myPartyName = (): string | null => party.current?.members.find(m => m.id === party.me)?.name || null;
const roleOf = (p: Party | null) => (p && p.host && p.you && p.host.id === p.you ? 'host' : 'guest');

// `to`: the people asked in (ids). They, whoever is in and whoever has the code see it.
export const createParty = async (item: PartyItem, to: string[] = []) => {
  const p = await ask({type: 'party_create', item, device: deviceId, to}, 3000);
  party.current = p;
  party.role = 'host';
  party.fresh = true;
  party.me = p.you || null;
  roughClock(p);
  return p;
};
export const joinParty = async (code: string) => {
  const p = await ask({type: 'party_join', code: String(code || '').toUpperCase().trim(), device: deviceId}, 7000);
  party.current = p;
  party.role = roleOf(p); // back on the same TV, a host is still the host
  party.fresh = false;
  party.me = p.you || null;
  roughClock(p);
  return p;
};
// What somebody without Aurora open is sent.
export const inviteWords = (what: string, code: string) => `Watch ${what} with me on Aurora. Code ${code}: ${getBaseUrl()}/#/party/${code}`;
// More people, while it runs. (Asked in while there is no line: asked when it is back.)
let unasked: string[] = [];
export const askMore = (to: string[]) => {
  if (party.current && !send({type: 'party_ask', to})) unasked.push(...to);
};
let back = false; // it is seen again, and waits for the server's word where the others are
let pressed: number | null = null; // Play, pressed while aside: where
// Pressed while there was no line: said when it is back, unless the others are long past it by then.
let unsaid: {playing: boolean; position: number; kind: PartyStateMsg['kind']; at: number} | null = null;
const UNSAID_MS = 20000;
const out = () => {
  party.current = null;
  party.role = null;
  party.me = null;
  party.aside = back = false;
  pressed = unsaid = null;
  unasked = [];
};
// `handover`: a host leaves the party running — the next member hosts.
export const leaveParty = ({handover = false}: {handover?: boolean} = {}) => {
  if (!party.current) return;
  send({type: 'party_leave', ...(handover ? {handover: true} : {})});
  out();
};
// The socket came back (Wi-Fi, the server restarting): take our place in the
// party again and land where it is now.
let rejoining = false;
const rejoin = () => {
  if (!party.current || rejoining || !isOpen()) return;
  rejoining = true;
  send({type: 'party_join', code: party.current.code, device: deviceId, rejoin: true, aside: party.aside && !back});
  setTimeout(() => {
    rejoining = false;
  }, 4000);
  syncClock();
};
onSocketOpen(() => {
  rejoining = false; // (asked on the line before this one: its answer never comes)
  if (party.current) setTimeout(rejoin, 50);
});
// The film is out of sight (the app put away, another page over the player): the others go on without
// it, and it lands on them when it is back. (A Play from the old place would take everybody back there.)
export const sayAside = (position: number) => {
  if (!party.current || (party.aside && !back)) return;
  party.aside = true;
  back = false;
  pressed = null;
  send({type: 'party_aside', position: Math.max(0, position || 0)});
};
export const backInParty = () => {
  if (!party.current || !party.aside) return;
  back = true; // (aside until the answer: its old place is told to nobody)
  rejoining = false;
  rejoin(); // (with no line yet, the line's coming back does it)
};
const endLocally = (reason: string) => {
  if (!party.current) return;
  out();
  showToast(reason);
  for (const fn of listeners.ended) fn({reason});
};
// This TV's film stalled while the party plays / has enough again.
export const sendPartyBuffering = (buffering: boolean, position: number) => {
  if (!party.current) return;
  send({type: 'party_buffer', buffering: !!buffering, position: Math.max(0, position || 0)});
};
export const REACTIONS = ['😂', '😮', '😍', '👏', '😱', '😢', '🔥', '👍'];
export const sendPartyReaction = (emoji: string) => {
  if (!party.current || !REACTIONS.includes(emoji)) return;
  send({type: 'party_react', emoji});
};
// A profile is left: so is its party, and a question still waiting for the
// server's answer is dropped (profileScope.ts).
registerProfileCache('party', () => {
  asks++;
  settle(false, 'left the profile');
  back = false;
  pressed = unsaid = null;
  unasked = [];
  leaveParty({handover: true});
});
// Host only: the party moves to another title (Up next); guests follow.
export const setPartyItem = (item: PartyItem) => {
  if (!party.current || party.role !== 'host') return;
  party.current.item = item;
  // (it has not begun: the next player must not land on the last one's place)
  party.current.state = {playing: false, position: 0, at: serverNow()};
  send({type: 'party_item', item});
};
export const sendPartyState = (playing: boolean, position: number, kind: PartyStateMsg['kind'] = 'sync') => {
  if (!party.current) return;
  // (nobody is taken to where this film stood while the others went on)
  if (party.aside) {
    if (kind !== 'sync') pressed = playing ? position : null;
    return;
  }
  // (somebody's own press: whatever the party was waiting for is over, and no word of it comes back here)
  if (kind !== 'sync' && party.current.waiting?.length) {
    party.current.waiting = [];
    for (const fn of listeners.update) fn(party.current);
  }
  if (playing || kind !== 'sync') party.fresh = false;
  const pos = Math.max(0, position || 0);
  const at = clockKnown() ? Math.round(serverNow()) : undefined;
  party.current.state = {playing: !!playing, position: pos, at: at || serverNow()};
  const went = send({type: 'party_state', playing: !!playing, position: pos, kind, ...(at ? {at} : {})});
  if (kind !== 'sync') unsaid = went ? null : {playing: !!playing, position: pos, kind, at: Date.now()};
};

onMessage('party_created', d => answered(d.party as Party));
onMessage('party_joined', d => {
  const p = d.party as Party | undefined;
  if (!d.rejoin) return p && answered(p, p.code);
  rejoining = false;
  if (!party.current || !p || p.code !== party.current.code) return;
  const {item} = party.current;
  const led = party.role === 'host';
  party.current = p;
  party.role = roleOf(p);
  party.me = p.you || party.me;
  if (back) party.aside = back = false;
  if (unasked.length) askMore(unasked.splice(0));
  for (const fn of listeners.update) fn(p);
  // The party is on another title: along, or (from the one who leads) the word that it moved was lost.
  if (item && p.item && String(p.item.id) !== String(item.id)) {
    if (led && party.role === 'host') return setPartyItem(item);
    for (const fn of listeners.item) fn({item: p.item, party: p, moved: true});
    return;
  }
  const late = unsaid;
  unsaid = null;
  const since = late ? Date.now() - late.at : 0;
  if (late && since < UNSAID_MS && !party.aside) return sendPartyState(late.playing, late.position + (late.playing ? since / 1000 : 0), late.kind);
  const waiting = p.waiting || [];
  const alone = p.members.length < 2;
  const from = pressed;
  if (!party.aside) pressed = null;
  // (Play was pressed before the answer, and the party stands: it goes on from there)
  if (from != null && !party.aside && !p.state.playing && !waiting.length) sendPartyState(true, alone ? from : p.state.position, 'play');
  const land = {...party.current.state, now: serverNow(), kind: waiting.length ? 'wait' : 'sync', waiting, rejoined: true, alone} as PartyStateMsg;
  for (const fn of listeners.state) fn(land);
});
onMessage('party_error', d => {
  if (d.rejoin) {
    rejoining = false;
    if (party.current && d.code === party.current.code) endLocally('The party ended while you were away');
    return;
  }
  // a play / pause the server could not place: we are not in the party on
  // this socket any more — take our place again
  if (d.lost) return rejoin();
  settle(false, d.message || 'party error');
});
onMessage('party_update', d => {
  const p = d.party as Party | undefined;
  if (!party.current || !p || p.code !== party.current.code) return;
  const wasHost = party.role === 'host';
  party.current = p;
  if (p.you) party.me = p.you;
  party.role = roleOf(p);
  if (d.joined) showToast(ltr(`${d.joined} joined the party`));
  if (d.left) showToast(ltr(`${d.left} left the party`));
  if (d.host && party.role === 'host' && !wasHost) showToast("You're the host now");
  else if (d.host) showToast(ltr(`${d.host} is the host now`));
  for (const fn of listeners.update) fn(p);
});
onMessage('party_state', d => {
  if (!party.current || d.code !== party.current.code) return;
  const st = d as unknown as PartyStateMsg;
  party.fresh = false;
  party.current.state = {playing: st.playing, position: st.position, at: st.at};
  party.current.waiting = st.kind === 'wait' ? st.waiting || [] : [];
  for (const fn of listeners.state) fn(st);
});
onMessage('party_react', d => {
  if (!party.current || d.code !== party.current.code) return;
  for (const fn of listeners.react) fn({emoji: String(d.emoji || ''), by: d.by ? String(d.by) : undefined});
});
onMessage('party_item', d => {
  const p = d.party as Party | undefined;
  if (!party.current || !p || p.code !== party.current.code) return;
  party.current = p;
  for (const fn of listeners.item) fn({item: d.item as PartyItem, party: p});
});
onMessage('party_ended', d => {
  if (!party.current || d.code !== party.current.code) return;
  out();
  showToast(ltr(String(d.reason || 'The party ended')));
  for (const fn of listeners.ended) fn({reason: d.reason as string | undefined});
});

// What the player needs to open a party's title: a torrent play-item travels
// with the party, a library id is enough on its own. Null when the party is
// gone. Mirrors the site's #/party/:code route.
export const resolvePartyRoute = async (
  code: string,
  onAway?: () => void, // no answer from Aurora itself (it is away, or starting again): nothing is known of the party
): Promise<{id: string; title: string; stream?: TorrentPlayItem} | null> => {
  let p: Party | null = null;
  try {
    p = await api.party(code);
  } catch (e) {
    if ((e as {status?: number}).status !== 404) onAway?.();
    return null;
  }
  if (!p || !p.item || !p.item.id) return null;
  const it = p.item;
  const title = it.showTitle && it.season != null && it.episode != null
    ? `${it.showTitle} · S${it.season} E${it.episode}`
    : String(it.title || 'Watch party');
  if (String(it.id).startsWith('torrent|')) {
    return {id: it.id, title, stream: it as unknown as TorrentPlayItem};
  }
  return {id: it.id, title};
};

/** Who leads when this one goes: someone who is there, else anyone. */
export const nextHost = () => {
  const others = (party.current?.members || []).filter(m => m.id !== party.me);
  return others.find(m => !m.away) || others[0] || null;
};
