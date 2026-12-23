// The marker while a finger moves it: where it is goes past the drawing of the player, straight to the
// line and the picture over it. The film goes there once, when the finger lifts.
import {liveValue} from '../../playback/liveValue';
import {fmt, Session} from '../../playback/session';
import {phoneNative} from '../native';
import {crossed} from './gestures';

const SLIP_S = 20; // a jump at least this long offers the way back
const BACK_MS = 6000;

export const landmarks = (p: Session) =>
  [p.recap?.end, (p.intro || p.autoIntro)?.start, (p.intro || p.autoIntro)?.end, p.credits].filter((t): t is number => t != null && isFinite(t) && t > 0 && t < p.dur);

export const makeDrag = (p: Session) => {
  // seconds; null: nobody moves it
  const at = liveValue<number | null>(null);
  let from = 0;
  const done = () => {
    at.set(null);
    p.set({seekPreview: null});
  };
  return {
    at,
    from: () => from,
    start: (sec?: number) => {
      from = p.pendingSeek ?? p.cur;
      p.show();
      if (p.hideTimer) clearTimeout(p.hideTimer);
      // (holds the film's own reports back from the line)
      p.set({seekPreview: from});
      at.set(sec ?? from);
    },
    move: (sec: number) => {
      const was = at.get();
      if (was == null) return;
      const to = Math.max(0, Math.min(Math.max(0, p.dur - 1), sec));
      if (crossed(landmarks(p), was, to)) phoneNative.haptic('tick');
      at.set(to);
    },
    end: () => {
      const to = at.get();
      done();
      if (to == null) return;
      p.looseSeek = 'coarse';
      p.seekNow(to);
      p.show();
      const back = from;
      if (Math.abs(to - back) >= SLIP_S) p.tell('', {label: `Back to ${fmt(back)}`, uiId: 'player.undoseek', run: () => p.seekNow(back)}, BACK_MS);
    },
    cancel: () => {
      done();
      p.show();
    },
  };
};
export type Drag = ReturnType<typeof makeDrag>;
