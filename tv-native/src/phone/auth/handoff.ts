// Google in a browser tab, without any drawing: which way runs here, and what is kept on the phone while
// the tab is up, so that a phone that closed the app meanwhile can still finish.
export type GoogleIntent = 'signin' | 'signup' | 'reset';

/** 'tab': the tab can come back to the address this phone uses. 'device': a code on this screen, typed at
 *  Google on another one. null: no Google here. The server decides. */
export function googleWay(info: {googleApp?: boolean; googleDevice?: boolean} | null | undefined): 'tab' | 'device' | null {
  if (info?.googleApp) return 'tab';
  return info?.googleDevice ? 'device' : null;
}

export const PENDING_TTL_MS = 10 * 60 * 1000;
type Pending = {verifier: string; intent: GoogleIntent; startedAt: number};
/** RFC 7636: 43 characters of base64url for 32 random bytes. */
export const isVerifier = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{43,128}$/.test(v);

/** What was kept before the tab opened: whole and under ten minutes old, or nothing. */
export function readPending(raw: string | null | undefined, now: number): Pending | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Partial<Pending>;
    if (!p || !isVerifier(p.verifier) || !['signin', 'signup', 'reset'].includes(p.intent as string)) return null;
    const at = Number(p.startedAt);
    if (!Number.isFinite(at) || at > now + 60_000 || now - at > PENDING_TTL_MS) return null;
    return {verifier: p.verifier, intent: p.intent as GoogleIntent, startedAt: at};
  } catch {
    return null;
  }
}
