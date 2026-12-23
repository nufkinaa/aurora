// The phone app's pure rules: what a finger means
// on the player, and what a link opens.
import {crossed, decideDrag, levelAfter, makeTaps, pinchVerdict, seekTarget, SEEK_SPAN_S, sideOf} from '../../src/phone/player/gestures';
import {parsePhoneLink, shareLink} from '../../src/phone/linkParse';
import {isWeakPhone} from '../../src/phone/lowEnd';
import {progressLine, shouldOffer, SNOOZE_MS} from '../../src/phone/update/rules';

describe('a finger on the film', () => {
  const screen = {width: 800, height: 400};
  test('a drag says what it is once it has gone a little way, and sideways wins', () => {
    expect(decideDrag(5, 3, {x: 100, y: 200}, screen)).toBeNull();
    expect(decideDrag(30, 10, {x: 100, y: 200}, screen)).toBe('seek');
    expect(decideDrag(-30, 29, {x: 100, y: 200}, screen)).toBe('seek');
    expect(decideDrag(4, -40, {x: 100, y: 200}, screen)).toBe('light');
    expect(decideDrag(4, -40, {x: 700, y: 200}, screen)).toBe('sound');
  });
  test('a pull from the top or the foot of the screen is the system’s', () => {
    expect(decideDrag(0, 40, {x: 100, y: 6}, screen)).toBeNull();
    expect(decideDrag(0, -40, {x: 700, y: 396}, screen)).toBeNull();
    // (and from its sides: that is Back, not a minute further)
    expect(decideDrag(60, 4, {x: 3, y: 200}, screen)).toBeNull();
    expect(decideDrag(-60, 4, {x: 797, y: 200}, screen)).toBeNull();
  });
  test('a screen’s width is SEEK_SPAN_S, half the film for a short one, and never past its ends', () => {
    expect(seekTarget(600, 400, 400, 7200)).toBe(600 + SEEK_SPAN_S);
    expect(seekTarget(0, 400, 400, 200)).toBe(100);
    expect(seekTarget(30, 400, 400, 60)).toBe(59);
    expect(seekTarget(10, -400, 400, 7200)).toBe(0);
  });
  test('levels: up is more, from nothing to all of it', () => {
    expect(levelAfter(0.5, -70, 200)).toBeCloseTo(1);
    expect(levelAfter(0.5, 70, 200)).toBeCloseTo(0);
    expect(levelAfter(0.5, 0, 200)).toBe(0.5);
  });
  test('two fingers: apart fills, together fits, in between nothing', () => {
    expect(pinchVerdict(100, 120)).toBe('fill');
    expect(pinchVerdict(100, 85)).toBe('fit');
    expect(pinchVerdict(100, 102)).toBeNull();
    expect(pinchVerdict(0, 300)).toBeNull();
  });
  test('the sides are a third each', () => {
    expect(sideOf(10, 300)).toBe(-1);
    expect(sideOf(150, 300)).toBe(0);
    expect(sideOf(290, 300)).toBe(1);
  });
  test('a place of the film is felt as the marker passes it, either way', () => {
    expect(crossed([30, 90], 20, 31)).toBe(true);
    expect(crossed([30, 90], 31, 20)).toBe(true);
    expect(crossed([30, 90], 31, 80)).toBe(false);
  });
  test('taps: a lone one shows at once and hides late; two are a jump, and each quick one after them another', () => {
    const t = makeTaps();
    expect(t.tap(1, 1000, true)).toEqual({now: 'show'});
    expect(t.tap(1, 1200, true)).toEqual({now: {jump: 1}});
    expect(t.tap(1, 1700, false)).toEqual({now: {jump: 1}});
    // (the other side, or too late: a new beginning)
    expect(t.tap(-1, 1800, false)).toEqual({later: 'hide'});
    expect(t.tap(-1, 1900, false)).toEqual({now: {jump: -1}});
    expect(t.tap(-1, 4000, false)).toEqual({later: 'hide'});
    expect(t.tap(0, 9000, false)).toEqual({later: 'hide'});
    expect(t.tap(0, 9100, false)).toEqual({now: 'fill'});
  });
});

describe('links into the app', () => {
  test('the website’s own addresses', () => {
    expect(parsePhoneLink('https://nufurora.com/#/movie/ab12cd')).toEqual({kind: 'item', action: 'detail', item: {id: 'ab12cd', title: '', type: 'movie', source: 'downloaded'}});
    expect(parsePhoneLink('https://www.nufurora.com/#/show/xyz')?.kind).toBe('item');
    expect(parsePhoneLink('https://nufurora.com/#/discover/series/tt0944947')).toMatchObject({kind: 'item', item: {imdbId: 'tt0944947', type: 'show', source: 'stream'}});
    expect(parsePhoneLink('https://nufurora.com/#/party/k2x9')).toEqual({kind: 'party', code: 'K2X9'});
    expect(parsePhoneLink('https://nufurora.com/#/search?q=the+bear')).toEqual({kind: 'search', q: 'the bear'});
    expect(parsePhoneLink('https://nufurora.com/#/remote')).toEqual({kind: 'screen', name: 'Remote'});
    expect(parsePhoneLink('https://nufurora.com/')).toBeNull();
    expect(parsePhoneLink('https://nufurora.com/#/')).toEqual({kind: 'tab', tab: 'home'});
  });
  test('another host, junk and bad ids are not opened', () => {
    expect(parsePhoneLink('https://evil.example/#/movie/ab12')).toBeNull();
    expect(parsePhoneLink('https://nufurora.com/#/discover/movie/notanid')).toBeNull();
    expect(parsePhoneLink('https://nufurora.com/#/movie/<script>')).toBeNull();
    expect(parsePhoneLink(null)).toBeNull();
  });
  test('the notification’s item links (the TV’s format) and the app’s own scheme', () => {
    const d = encodeURIComponent(JSON.stringify({id: 'e1', title: 'Pilot', season: 1, episode: 1}));
    expect(parsePhoneLink(`aurora://open?a=play&d=${d}`)).toMatchObject({kind: 'item', action: 'play', item: {id: 'e1'}});
    expect(parsePhoneLink(`aurora-phone://open?a=detail&d=${d}`)).toMatchObject({kind: 'item', action: 'detail'});
    expect(parsePhoneLink('aurora://open?a=play&d=%7Bbroken')).toBeNull();
    expect(parsePhoneLink('aurora-phone://movie/ab12cd')).toMatchObject({kind: 'item', item: {id: 'ab12cd'}});
  });
  test('share links round-trip', () => {
    const film = shareLink('https://nufurora.com', {id: 'ab12cd', type: 'movie', source: 'downloaded'})!;
    expect(film).toBe('https://nufurora.com/#/movie/ab12cd');
    expect(parsePhoneLink(film)).toMatchObject({kind: 'item', item: {id: 'ab12cd'}});
    expect(shareLink('https://nufurora.com/', {imdbId: 'tt1', type: 'show', source: 'stream'})).toBe('https://nufurora.com/#/discover/series/tt1');
    expect(shareLink('', {source: 'stream'})).toBeNull();
  });
});

describe('a weak phone (lowEnd.ts)', () => {
  const GB = 1024 ** 3;
  test('Android or perfTier says low-RAM, under 3.5 GB, or Android 8.1 and older', () => {
    expect(isWeakPhone(true, 8 * GB, 35)).toBe(true);
    expect(isWeakPhone(false, 3 * GB, 35)).toBe(true);
    expect(isWeakPhone(false, 4 * GB, 27)).toBe(true);
    expect(isWeakPhone(false, 4 * GB, 28)).toBe(false);
    expect(isWeakPhone(false, 8 * GB, 35)).toBe(false);
    // nothing known about the memory: not weak on that alone
    expect(isWeakPhone(false, undefined, 35)).toBe(false);
    expect(isWeakPhone(false, 0, 'ios')).toBe(false);
  });
});

describe('the phone app’s update offer (phone/update/rules.ts)', () => {
  test('a version is offered unless Later held that same version back, for a day', () => {
    const now = 1_000_000;
    expect(shouldOffer('1.0.1', null, now)).toBe(true);
    expect(shouldOffer('1.0.1', {version: '1.0.1', until: now + 1000}, now)).toBe(false);
    expect(shouldOffer('1.0.1', {version: '1.0.1', until: now - 1}, now)).toBe(true);
    expect(shouldOffer('1.0.2', {version: '1.0.1', until: now + SNOOZE_MS}, now)).toBe(true);
    expect(shouldOffer(null, null, now)).toBe(false);
  });
  test('the progress line', () => {
    expect(progressLine(0, 0)).toBe('One moment');
    expect(progressLine(21 * 1024 ** 2, 42 * 1024 ** 2)).toBe('50% of 42.0 MB');
    expect(progressLine(5 * 1024 ** 2, 0)).toBe('5.0 MB');
  });
});
