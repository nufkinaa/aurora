// A progress save that did not arrive is sent again (src/progressRetry.ts;
// streaming round 3: 502s on TVs in the household's stats).
import {PROGRESS_RETRY_MS, retryableSave, withSaveRetry} from '../../src/progressRetry';

describe('a progress save that did not arrive', () => {
  const noWait = () => Promise.resolve();
  test('a 502, then an answer: sent again, the answer wins', async () => {
    const tries: number[] = [];
    const r = await withSaveRetry(
      async n => {
        tries.push(n);
        if (n === 0) throw Object.assign(new Error('502'), {status: 502});
        return 'ok';
      },
      () => true,
      noWait,
    );
    expect(r).toBe('ok');
    expect(tries).toEqual([0, 1]);
  });
  test('no line at all: twice more, 2 s and 8 s later, then it gives up', async () => {
    const waits: number[] = [];
    let n = 0;
    await expect(
      withSaveRetry(
        async () => {
          n++;
          throw Object.assign(new Error('Cannot reach server'), {status: 0});
        },
        () => true,
        async ms => {
          waits.push(ms);
        },
      ),
    ).rejects.toThrow('Cannot reach server');
    expect(n).toBe(3);
    expect(waits).toEqual(PROGRESS_RETRY_MS);
  });
  test('a refusal (4xx) is an answer: never sent again', async () => {
    let n = 0;
    await expect(
      withSaveRetry(
        async () => {
          n++;
          throw Object.assign(new Error('nope'), {status: 403});
        },
        () => true,
        noWait,
      ),
    ).rejects.toThrow('nope');
    expect(n).toBe(1);
  });
  test('a newer save of the same title went meanwhile: this one stops', async () => {
    let n = 0;
    let current = true;
    await expect(
      withSaveRetry(
        async () => {
          n++;
          throw Object.assign(new Error('502'), {status: 502});
        },
        () => current,
        async () => {
          current = false;
        },
      ),
    ).rejects.toThrow('502');
    expect(n).toBe(1);
  });
  test('what is worth sending again', () => {
    expect(retryableSave({status: 0})).toBe(true);
    expect(retryableSave({status: 502})).toBe(true);
    expect(retryableSave({status: 503})).toBe(true);
    expect(retryableSave({status: 400})).toBe(false);
    expect(retryableSave({status: 409})).toBe(false);
    expect(retryableSave(new TypeError('Network request failed'))).toBe(true);
  });
});
