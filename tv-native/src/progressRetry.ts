// A progress save that did not arrive is tried again. The player saves every 5 s, so one lost mid-film costs a
// few seconds; but the last one, as somebody leaves, is where the film goes on. A save that failed on the way
// (no line, a 5xx) is sent again twice, 2 s and 8 s later, carrying the moment it was really made (`at`), so
// the server keeps whichever of the device's saves is newest. A newer save of the same title ends the retry; a
// refusal (4xx) is an answer, never repeated. When both were in vain, api.ts keeps the save until it next
// reads the history (historySettled).
//
// Pure (no network, no timers of its own): api.ts wires it.

export const PROGRESS_RETRY_MS = [2000, 8000];

/** Worth sending again: no answer at all (status 0), or the server / its proxy failed (5xx). */
export const retryableSave = (e: unknown): boolean => {
  const s = e && typeof e === 'object' ? (e as {status?: unknown}).status : undefined;
  return typeof s === 'number' ? s === 0 || s >= 500 : true;
};

/** Run `attempt(0)`; while it fails retryably and `current()` is still true,
 *  wait and run `attempt(n)` again. Resolves with the first success, or
 *  rejects with the last error. `wait` answers true when it was cut short: a
 *  try before its time takes none of the later ones away. */
export const withSaveRetry = async <T>(
  attempt: (n: number) => Promise<T>,
  current: () => boolean,
  wait: (ms: number) => Promise<unknown> = ms => new Promise<void>(r => setTimeout(r, ms)),
  delays: number[] = PROGRESS_RETRY_MS,
): Promise<T> => {
  let waited = 0;
  for (let n = 0; ; n++) {
    try {
      return await attempt(n);
    } catch (e) {
      if (waited >= delays.length || !retryableSave(e)) throw e;
      if ((await wait(delays[waited])) !== true) waited++;
      if (!current()) throw e;
    }
  }
};
