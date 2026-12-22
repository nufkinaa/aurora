// The remote's rules and its words, the website's (public/js/remote.js, screens/remote.js).
import type {HeroItem, HomeRow} from '../../api';
import {PLAY_ON} from '../../remote/playOnWords';
import type {NowState} from '../../remote/protocol';
import type {Device} from './controller';

/** Where the film is now: the TV's last word, moved on by the time since. Never past the end. */
export const livePos = (v: {position: number; at: number; paused: boolean; buffering?: boolean; duration: number}, now: number) => {
  if (v.paused || v.buffering) return v.position;
  const p = v.position + Math.max(0, now - v.at) / 1000;
  return v.duration ? Math.min(v.duration, p) : p;
};

/** `by` seconds from `pos`, inside the film. */
export const skipTo = (pos: number, by: number, duration: number) => Math.max(0, Math.min(duration || Infinity, pos + by));

/** Which TV is shown: the one asked for while it is on, else the one that plays, the last one used, the
 *  first. One asked for by name stays when it goes, and so does any while none is on: it may come back. */
export function autoPick(list: Device[], current: string | null, last: string | null, asked = false): string | null {
  if (current && (asked || !list.length || list.some(d => d.deviceId === current))) return current;
  const d = list.find(x => x.state?.now) || (last && list.find(x => x.deviceId === last)) || list[0];
  return d ? d.deviceId : current;
}

const seOf = (n: {season?: number | null; episode?: number | null}) => (n.season != null && n.episode != null ? `S${n.season} E${n.episode}` : '');

/** What a TV is doing, in a few words. */
export function deviceLine(d: Device): string {
  if (d.wall) return PLAY_ON.onWall;
  const s = d.state;
  if (s?.appState === 'background') return 'Aurora is in the background';
  const n = s?.now;
  if (n) return `${n.paused ? 'Paused' : 'Playing'} · ${[n.showTitle || n.title, n.showTitle ? seOf(n) : ''].filter(Boolean).join(' · ')}`;
  return s?.screen === 'home' ? 'On Home' : 'Ready';
}
/** Whose it is, when it is someone else's, and what it does. */
export const pickerSub = (d: Device) => `${d.mine !== false || d.wall ? '' : `${d.profile?.name || 'Someone'} · `}${deviceLine(d)}`;

/** The line under the top: what is in the way, or nothing. */
export function newsOf(online: boolean, wanted: string | null, d: Device | null, anyOn: boolean): string {
  if (!online) return 'Reconnecting';
  if (d?.state?.appState === 'background') return `Aurora is not in front on ${d.name}. Open it there.`;
  if (wanted && !d && anyOn) return "That one isn't on any more. Choose another above.";
  return '';
}

/** Nothing is on: how to get one here. */
export const howToGetOne = (name: string, household: boolean) => `Open Aurora on your TV, signed in as ${name || 'you'}, and it shows up here.${household ? ' So do the other TVs of the house.' : ''}`;
/** A TV is on and plays nothing. */
export const idleHint = (d: Device) => (d.wall ? `${d.name} asks who is watching. Pick something and it opens as you.` : `Pick something and it plays on ${d.name}.`);

/** "S1 E2 · Its name" under the show's name. */
export function subOf(n: NowState): string {
  const own = n.epTitle || (n.showTitle && n.title !== n.showTitle ? n.title : '');
  return [seOf(n), own].filter(Boolean).join(' · ');
}

/** What they were watching, for a TV that plays nothing: eight, and nothing that is not on the server. */
export function idleItems(rows: HomeRow[] | null | undefined): HeroItem[] {
  return ((rows || []).find(r => r.id === 'continue')?.items || []).filter(it => it?.id && !String(it.id).startsWith('torrent|')).slice(0, 8);
}
export const goingAt = (it: HeroItem) => (it.progress && !it.progress.finished ? it.progress.position || 0 : 0);

/** How late the subtitles are set, and that after a press. */
export const delayText = (v: number) => (v ? `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(1)} s` : 'In time');
export const nudged = (now: number, by: number) => Math.round(((now || 0) + by) * 10) / 10;

export const volumeOk = (d: Device | null) => !!(d?.state?.volume?.supported && d.caps?.volume);

// A swipe over the pad is an arrow, and a long one keeps stepping.
const FIRST_DP = 28;
const NEXT_DP = 70;
export type Dir = 'up' | 'down' | 'left' | 'right';
export const swipeDir = (dx: number, dy: number, going: boolean): Dir | null => {
  if (Math.hypot(dx, dy) < (going ? NEXT_DP : FIRST_DP)) return null;
  return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
};

/** The second under a finger at `x` of a line `wide` long. */
export const secondAt = (x: number, wide: number, duration: number) => (wide > 0 ? Math.max(0, Math.min(1, x / wide)) * duration : 0);
