// What this device played, as the player saved it: Home shows it in Continue Watching before the server has
// said so.
import {registerProfileCache} from './profileScope';

type Played = {position: number; duration: number; at: number; over: boolean};
const played = new Map<string, Played>();
registerProfileCache('playedHere', () => played.clear());

// (what the server calls seen: src/media/continuerow.js)
const SEEN = 0.92;

/** `credits`: where this film's begin, when that is known. */
export const notePlayed = (id: string, position: number, duration: number, credits: number | null = null) =>
  void played.set(id, {position, duration, at: Date.now(), over: position >= (credits ?? duration * SEEN)});
/** Where `id` was left, if it was played here after `since`. */
export const playedSince = (id: string, since: number): Played | null => {
  const it = played.get(id);
  return it && it.at >= since ? it : null;
};
