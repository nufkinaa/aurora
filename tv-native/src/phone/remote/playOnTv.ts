// What plays moves to a TV (sendToTv: it is asked first, then the phone's own player waits and the remote
// opens), or comes from it to this phone (continueHere). At the same second, with the same subtitles and
// sound.
import {StackActions} from '@react-navigation/native';
import {openActions} from '../../overlay';
import {showToast} from '../../toast';
import {navRef} from '../../rootNav';
import {playerParams} from '../../remote/playItem';
import {PLAY_ON, playOnTitle} from '../../remote/playOnWords';
import type {NowState} from '../../remote/protocol';
import {pushPhone} from '../nav';
import {command, Device, playOn, wireItem} from './controller';

type Item = Parameters<typeof wireItem>[0];
type SendOpts = {
  position?: number | null;
  /** read when the TV is chosen (the phone's player goes on playing while the sheet is up) */
  positionAt?: () => number;
  restart?: boolean;
  subLang?: string | null;
  audioLang?: string | null;
  after?: () => void;
};

/** Whose TV it is, or that it asks who is watching. */
export const tvTag = (d: Device): string | undefined => (d.wall ? PLAY_ON.onWall : d.mine === false && d.profile ? d.profile.name : undefined);

export function sendToTv(tvs: Device[], item: Item, o: SendOpts = {}) {
  if (!tvs.length) return;
  const what = playOnTitle(item);
  const go = async (d: Device) => {
    const r = await playOn(d, item, {...o, position: o.positionAt ? o.positionAt() : o.position});
    if (!r.ok) return;
    o.after?.();
    pushPhone('Remote', {deviceId: d.deviceId});
  };
  openActions({
    title: tvs.length === 1 ? PLAY_ON.confirm(tvs[0].name, what) : PLAY_ON.pick,
    sub: tvs.length === 1 ? undefined : what,
    items: tvs.map(d => ({label: d.name, tag: tvTag(d), uiId: 'phone.remote.device', onPress: () => go(d)})),
  });
}

/** What a player plays, as a TV is told it. */
export const fromNow = (n: NowState): {item: Item; position: number; subLang: string | null; audioLang: string | null} => ({
  item: {id: n.id, title: n.epTitle || n.title, showTitle: n.showTitle, showId: n.showTitle ? 'show' : null, season: n.season, episode: n.episode, poster: n.poster, duration: n.duration || null},
  position: n.position || 0,
  subLang: n.sub == null ? 'off' : n.subs.find(t => t.id === n.sub)?.lang || null,
  audioLang: n.audios.find(t => t.id === n.audio)?.lang || null,
});

/** Where the film is now: the TV's last word, moved on by the time since it came. Never past the end. */
export const livePosition = (n: Pick<NowState, 'position' | 'paused' | 'buffering' | 'duration'>, heardAt: number | undefined, now = Date.now()) => {
  const at = (n.position || 0) + (n.paused || n.buffering || !heardAt ? 0 : Math.max(0, (now - heardAt) / 1000));
  return Math.max(0, n.duration ? Math.min(n.duration, at) : at);
};

export async function continueHere(d: Device | null, n: NowState | null) {
  if (!d || !n) {
    showToast(PLAY_ON.nothingThere(d ? d.name : 'the TV'));
    return false;
  }
  const at = livePosition(n, d.heardAt);
  const f = fromNow(n);
  if (!n.paused) await command(d.deviceId, 'pause');
  const params = playerParams({
    item: {id: n.id, title: n.title, showTitle: n.showTitle, epTitle: n.epTitle, season: n.season, episode: n.episode, type: null, imdbId: null, poster: n.poster, duration: n.duration || null},
    position: at,
    restart: false,
    subLang: f.subLang,
    audioLang: f.audioLang,
  });
  if (!navRef.isReady()) return false;
  // the remote gives way to the player, and so does the player that handed the title over: with one
  // paused under the other, Back left the app
  const st = navRef.getRootState?.() as {index?: number; routes?: {name: string}[]} | undefined;
  const below = st && st.routes && typeof st.index === 'number' ? st.routes[st.index - 1] : null;
  if (below && below.name === 'Player') {
    navRef.dispatch(StackActions.pop());
    navRef.dispatch(StackActions.replace('Player', params));
  } else navRef.dispatch(StackActions.replace('Player', params));
  showToast(PLAY_ON.continued(d.name));
  return true;
}
