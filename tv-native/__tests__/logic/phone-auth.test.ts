// Signing in on the phone: Google's way back into the app, the hand-off kept across a cold start, which
// Google way runs. (What an answer or a refusal means is shared with the TV: auth-flow.test.ts.)
export {};
declare const __dirname: string;
import {isAuthLink, parseGoogleAuth, parsePhoneLink} from '../../src/phone/linkParse';
import {googleWay, isVerifier, PENDING_TTL_MS, readPending} from '../../src/phone/auth/handoff';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CODE = 'q2Vw8xY_-AbCdEfGhIjKlMnOpQrStUvWxYz0123456A';

describe('Google comes back to the app (aurora-phone://auth/google)', () => {
  test('a code, as the server sends it', () => {
    expect(parseGoogleAuth(`aurora-phone://auth/google?code=${CODE}`)).toEqual({kind: 'googleAuth', code: CODE, error: null});
    expect(parsePhoneLink(`aurora-phone://auth/google?code=${CODE}`)).toEqual({kind: 'googleAuth', code: CODE, error: null});
    expect(parseGoogleAuth(`AURORA-PHONE://auth/google/?code=${CODE}#x`)?.code).toBe(CODE);
  });
  test('an error, in the server’s words (decoded, plus signs as spaces)', () => {
    expect(parseGoogleAuth('aurora-phone://auth/google?error=Google+said+no.')).toEqual({kind: 'googleAuth', code: null, error: 'Google said no.'});
    expect(parseGoogleAuth('aurora-phone://auth/google?error=That%20Google%20account%20is%20blocked.')?.error).toBe('That Google account is blocked.');
  });
  test('an error wins over a code; a code that cannot be one is dropped with words', () => {
    expect(parseGoogleAuth(`aurora-phone://auth/google?code=${CODE}&error=No`)).toEqual({kind: 'googleAuth', code: null, error: 'No'});
    const bad = parseGoogleAuth('aurora-phone://auth/google?code=<script>');
    expect(bad?.code).toBeNull();
    expect(bad?.error).toMatch(/did not finish/);
    expect(parseGoogleAuth('aurora-phone://auth/google')?.code).toBeNull();
  });
  test('control characters never reach the screen; long words are cut', () => {
    const e = parseGoogleAuth(`aurora-phone://auth/google?error=${encodeURIComponent('a\nb\u0007c' + 'x'.repeat(400))}`)?.error || '';
    expect(e).not.toMatch(/[\u0000-\u001f]/);
    expect(e.length).toBeLessThanOrEqual(200);
  });
  test('other app links are not mistaken for it, and it is not a page of the app', () => {
    expect(parseGoogleAuth('aurora-phone://movie/abc')).toBeNull();
    expect(parseGoogleAuth('https://nufurora.com/#/auth/google?code=x')).toBeNull();
    expect(parseGoogleAuth('aurora-phone://auth/googlex?code=' + CODE)).toBeNull();
    expect(parsePhoneLink('aurora-phone://auth/other')).toBeNull();
  });
});

describe('an emailed reset link opens the new-password step (nufurora.com/#/reset/<token>)', () => {
  const T = 'Ab3_-xY9Ab3_-xY9Ab3_-xY9Ab3_-xY9Ab3_-xY9Ab3';
  test('on the site, on the server this phone uses, and on the app’s own scheme', () => {
    expect(parsePhoneLink(`https://nufurora.com/#/reset/${T}`)).toEqual({kind: 'resetLink', token: T});
    expect(parsePhoneLink(`https://www.nufurora.com/#/reset/${T}`)).toEqual({kind: 'resetLink', token: T});
    expect(parsePhoneLink(`http://10.0.0.5:4000/#/reset/${T}`, ['nufurora.com', '10.0.0.5:4000'])).toEqual({kind: 'resetLink', token: T});
    expect(parsePhoneLink(`aurora-phone://reset/${T}`)).toEqual({kind: 'resetLink', token: T});
  });
  test('a token that cannot be one, or a stranger’s site: nothing', () => {
    expect(parsePhoneLink('https://nufurora.com/#/reset/short')).toBeNull();
    expect(parsePhoneLink('https://nufurora.com/#/reset/')).toBeNull();
    expect(parsePhoneLink(`https://nufurora.com/#/reset/${'x'.repeat(201)}`)).toBeNull();
    expect(parsePhoneLink('https://nufurora.com/#/reset/<script>alert(1)</script>xxxxxxxxxx')).toBeNull();
    expect(parsePhoneLink(`https://evil.example/#/reset/${T}`)).toBeNull();
  });
  test('it and Google’s answer belong to the sign-in screens; pages do not', () => {
    expect(isAuthLink(parsePhoneLink(`https://nufurora.com/#/reset/${T}`))).toBe(true);
    expect(isAuthLink(parsePhoneLink(`aurora-phone://auth/google?code=${CODE}`))).toBe(true);
    expect(isAuthLink(parsePhoneLink('https://nufurora.com/#/movie/abc'))).toBe(false);
    expect(isAuthLink(null)).toBe(false);
  });
});

describe('the hand-off kept before the tab opens (a cold start can finish it)', () => {
  const now = 1_800_000_000_000;
  const verifier = crypto.randomBytes(32).toString('base64url');
  const keep = (o: object) => JSON.stringify({verifier, intent: 'signin', startedAt: now - 1000, ...o});
  test('a verifier is 43 base64url characters (32 random bytes)', () => {
    expect(verifier).toHaveLength(43);
    expect(isVerifier(verifier)).toBe(true);
    expect(isVerifier('short')).toBe(false);
    expect(isVerifier(verifier.slice(0, 42) + '=')).toBe(false);
  });
  test('the challenge the server checks: base64url(sha256(verifier)) — RFC 7636’s own example', () => {
    const v = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(crypto.createHash('sha256').update(v, 'ascii').digest('base64url')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });
  test('whole and fresh: used', () => {
    expect(readPending(keep({}), now)).toEqual({verifier, intent: 'signin', startedAt: now - 1000});
    for (const intent of ['signin', 'signup', 'reset']) expect(readPending(keep({intent}), now)?.intent).toBe(intent);
  });
  test('ten minutes old, from the future, broken or for something else: never used', () => {
    expect(readPending(keep({startedAt: now - PENDING_TTL_MS - 1}), now)).toBeNull();
    expect(readPending(keep({startedAt: now - PENDING_TTL_MS + 1000}), now)).not.toBeNull();
    expect(readPending(keep({startedAt: now + 5 * 60_000}), now)).toBeNull();
    expect(readPending(keep({intent: 'admin'}), now)).toBeNull();
    expect(readPending(keep({verifier: 'x'}), now)).toBeNull();
    expect(readPending('{not json', now)).toBeNull();
    expect(readPending(null, now)).toBeNull();
  });
});

describe('which Google way runs (the server decides with googleApp)', () => {
  test('the Custom Tab when the server says it can come back; else the code on screen; else none', () => {
    expect(googleWay({googleApp: true, googleDevice: true})).toBe('tab');
    expect(googleWay({googleApp: false, googleDevice: true})).toBe('device');
    expect(googleWay({googleApp: false, googleDevice: false})).toBeNull();
    expect(googleWay({})).toBeNull();
    expect(googleWay(null)).toBeNull();
  });
});

describe('the phone app hands Google to a Custom Tab and gets the answer back', () => {
  const read = (p: string) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
  test('the manifest routes aurora-phone:// to the one singleTask activity and can see browsers', () => {
    const m = read('android/app/src/phone/AndroidManifest.xml');
    expect(m).toMatch(/android:launchMode="singleTask"/);
    expect(m).toMatch(/<data android:scheme="aurora-phone" \/>/);
    expect(m).toMatch(/android\.support\.customtabs\.action\.CustomTabsService/);
  });
  test('the version the phone says is the one Gradle builds', () => {
    const g = read('android/app/build.gradle');
    const u = read('src/update.ts');
    const name = /applicationId "com\.aurora\.phone"\s+versionCode (\d+)\s+versionName "([^"]+)"/.exec(g);
    expect(name && name[2]).toBe(/PHONE_APP_VERSION = '([^']+)'/.exec(u)?.[1]);
  });
});
