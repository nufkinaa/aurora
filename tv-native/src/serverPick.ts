// Which server this run talks to: the order, the waits, the one second look.
//
// The list's order is the priority, always (api.ts SERVER_CANDIDATES): the first address that answers is the
// server, and a later one is asked only once every address before it has been given up on. One after the
// other: the second may only be used once the first has failed, so asking it early brings nothing.
//
// How long an address is waited for:
//  - an internet address (https, or a name): 3 s. A DNS lookup, a TCP and a TLS handshake and one small GET
//    are 4 to 5 round trips, ~1.5 s on a poor line; a lost SYN is sent again after 1 s;
//  - an address in the house (http to a private IP): 2 s. It answers in milliseconds or not at all.
//
// The first address gets one second look, inside a fixed budget: the first ping after a box wakes can be lost
// while its Wi-Fi comes out of power-save. Both tries together never take more than FIRST_BUDGET_MS, and one
// that failed at once (no route yet) is not repeated before RETRY_NOT_BEFORE_MS.
//
// So: nufurora.com answers → the house server is never asked. At home with the internet down → the house
// server after ~0.6 s when the router refuses at once, after 4.5 s at the latest when packets vanish.
// Neither → 4.5 s + 2 s.
//
// Pure: the ping and the clock are handed in (__tests__/logic/server-pick.test.ts).

export const INTERNET_PING_MS = 3000;
export const LAN_PING_MS = 2000;
/** The first address's two tries together. */
export const FIRST_BUDGET_MS = 4500;
/** The second look does not start earlier than this after the first began. */
export const RETRY_NOT_BEFORE_MS = 600;
/** …and is not worth starting with less than this left of the budget. */
const RETRY_MIN_MS = 1000;

/** http to a private or loopback IPv4 address: the house server, a QA PC. */
export const isLanUrl = (url: string) =>
  /^http:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.|localhost[:/]?)/i.test(url);

export const pingBudget = (url: string) => (isLanUrl(url) ? LAN_PING_MS : INTERNET_PING_MS);

type PickDeps = {
  /** True when `url` answered inside `timeoutMs`. Never rejects, never takes
   *  longer than `timeoutMs` (api.ts pingUrl guarantees both). */
  ping: (url: string, timeoutMs: number) => Promise<boolean>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  /** every wait times this (default 1: the TV's). A phone on mobile data can take seconds for its first TLS
   *  handshake; the phone app passes 2. */
  scale?: number;
};

/** The first address, in list order, that answers — or null. */
export async function pickServer(candidates: readonly string[], d: PickDeps): Promise<string | null> {
  for (let i = 0; i < candidates.length; i++) {
    const url = candidates[i].replace(/\/+$/, '');
    const k = d.scale && d.scale > 0 ? d.scale : 1;
    const wait = pingBudget(url) * k;
    const t0 = d.now();
    if (await d.ping(url, wait)) return url;
    if (i !== 0) continue;
    // the first address's second look
    const pause = RETRY_NOT_BEFORE_MS * k - (d.now() - t0);
    if (pause > 0) await d.sleep(pause);
    const left = Math.min(wait, FIRST_BUDGET_MS * k - (d.now() - t0));
    if (left >= RETRY_MIN_MS && (await d.ping(url, left))) return url;
  }
  return null;
}

// ---- the first launch's patience ----
// Straight after a phone boots, after an install, or while a TV's Wi-Fi is still joining, the app's sockets go
// nowhere for several seconds, to a healthy server. So while the whole start has taken less than PATIENCE_MS,
// the list is walked again after a little wait (BACKOFF_MS, growing), and the loading screen says so; only
// then is it the offline screen. The further rounds ask with shorter pings (RETRY_SCALE of the waits): one
// sent while the network was asleep stays dead after it wakes, so a fresh one often notices sooner.
export const PATIENCE_MS = 15000;
const BACKOFF_MS = [500, 1000, 1500, 2000];
export const RETRY_SCALE = 0.75;

type PatientDeps = PickDeps & {
  /** told before each further round: the round about to start (2, 3, …) and the time spent so far */
  onWait?: (round: number, spentMs: number) => void;
};

/** pickServer, again and again with a growing pause, for up to PATIENCE_MS in all. */
export async function pickServerPatiently(candidates: readonly string[], d: PatientDeps): Promise<string | null> {
  const t0 = d.now();
  for (let round = 1; ; round++) {
    const url = await pickServer(candidates, round === 1 ? d : {...d, scale: RETRY_SCALE});
    if (url) return url;
    const spent = d.now() - t0;
    const pause = BACKOFF_MS[Math.min(round - 1, BACKOFF_MS.length - 1)];
    // a further round only when it can still start inside the patience
    if (spent + pause >= PATIENCE_MS) return null;
    d.onWait?.(round + 1, spent);
    await d.sleep(pause);
  }
}
