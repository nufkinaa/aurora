// A question that is asked once, as a page opens, and whose answer then stands for as long as the page does.
// Where nobody answered (the Wi-Fi was gone for a moment, Aurora was starting again) it is asked again: when
// the server says hello, or after a while where the line was there all along.
import {noAnswer} from './authFlow';
import {onMessage} from './realtime';

const AGAIN_MS = [2000, 5000, 15000, 60000, 600000];

const helloOr = (ms: number) =>
  new Promise<void>(done => {
    const end = () => {
      off();
      clearTimeout(t);
      done();
    };
    const off = onMessage('welcome', end);
    const t = setTimeout(end, ms);
  });

/** `wanted`: somebody still waits for it. `missed`: what to do meanwhile, each time there was no answer. */
export async function again<T>(ask: () => Promise<T>, wanted: () => boolean = () => true, missed?: () => void): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await ask();
    } catch (e) {
      if (!noAnswer(e) || n >= AGAIN_MS.length || !wanted()) throw e;
      missed?.();
      await helloOr(AGAIN_MS[n]);
      if (!wanted()) throw e;
    }
  }
}
