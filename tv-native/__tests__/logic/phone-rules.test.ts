// The phone app's pure rules: what a finger means
// on the player, what a link opens, how a save to the phone is picked and
// described.
import {crossed, decideDrag, levelAfter, makeTaps, pinchVerdict, seekTarget, SEEK_SPAN_S, sideOf} from '../../src/phone/player/gestures';
import {parsePhoneLink, shareLink} from '../../src/phone/linkParse';
import {defaultSound, fromNative, fromSaver, jobLook, markOf, markWords, nextSaved, noRoomText, pickOption, roomFor, sizeText, soundLabel} from '../../src/phone/offline/rules';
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

describe('saving to this device (the phone)', () => {
  const options = [
    {quality: 'original', label: 'Original quality', sizeBytes: 4e9, instant: true},
    {quality: '720', label: '720p', sizeBytes: 1e9},
    {quality: '480', label: '480p', sizeBytes: 5e8},
  ];
  test('a remembered quality, the nearest smaller, else the smallest; ask asks', () => {
    expect(pickOption(options, 'ask')).toBeNull();
    expect(pickOption(options, '720')?.quality).toBe('720');
    expect(pickOption(options, '1080')?.quality).toBe('720');
    expect(pickOption(options.slice(1), 'original')?.quality).toBe('720');
    expect(pickOption([{quality: '720', label: '720p', sizeBytes: 1}], '480')?.quality).toBe('720');
    expect(pickOption([], '720')).toBeNull();
  });
  test('room: the size and 5% to spare; unknown free space never blocks', () => {
    expect(roomFor(1000, 2000)).toBe(true);
    expect(roomFor(1000, 1040)).toBe(false);
    expect(roomFor(1000, 0)).toBe(true);
    expect(noRoomText(2 * 1024 ** 3, 512 * 1024 ** 2)).toMatch(/needs about 2\.0 GB and 512 MB is free/);
  });
  test('DownloadManager’s states (saves begun by 1.1.2 and older)', () => {
    expect(fromNative({status: 'running', bytes: 50, total: 200})).toEqual({state: 'saving', pct: 0.25, waitingWifi: false});
    expect(fromNative({status: 'paused', bytes: 0, total: 0, reason: 3}).waitingWifi).toBe(true);
    expect(fromNative({status: 'paused', bytes: 0, total: 0, reason: 2}).state).toBe('retrying');
    expect(fromNative({status: 'done'}).state).toBe('done');
    expect(fromNative({status: 'failed', reason: 1006}).error).toMatch(/1006/);
    expect(fromNative({status: 'gone'}).state).toBe('gone');
  });
  test('the phone’s own saver (OfflineSaver.kt): every state it reports', () => {
    expect(fromSaver({key: 'k', state: 'running', bytes: 50, total: 200, speed: 10})).toMatchObject({state: 'saving', pct: 0.25, waitingWifi: false, speed: 10, eta: 15});
    expect(fromSaver({key: 'k', state: 'queued', bytes: 0, total: 0}).state).toBe('queued');
    expect(fromSaver({key: 'k', state: 'queued', bytes: 10, total: 100}).state).toBe('saving'); // a part already here
    expect(fromSaver({key: 'k', state: 'retrying', bytes: 10, total: 100}).state).toBe('retrying');
    expect(fromSaver({key: 'k', state: 'wifi', bytes: 10, total: 100})).toMatchObject({state: 'saving', waitingWifi: true});
    expect(fromSaver({key: 'k', state: 'paused', pausedBy: 'you', bytes: 10, total: 100})).toMatchObject({state: 'paused', why: 'user', pct: 0.1});
    expect(fromSaver({key: 'k', state: 'paused', pausedBy: 'offline'}).why).toBe('offline');
    expect(fromSaver({key: 'k', state: 'failed', error: 'no room'}).error).toBe('no room');
    expect(fromSaver({key: 'k', state: 'done'}).state).toBe('done');
    expect(fromSaver({key: 'k', state: 'gone'}).state).toBe('gone');
  });
  test('a save’s row, in the website’s words (devicejobs.js)', () => {
    expect(jobLook({state: 'saving', pct: 0.42, speed: 3.1 * 1024 ** 2, eta: 240})).toEqual({tone: 'busy', head: 'Saving to this device · 42%', line: '3.1 MB/s · about 4 min left', bar: true});
    expect(jobLook({state: 'queued'})).toMatchObject({tone: 'wait', head: 'Waiting for its turn', bar: false});
    expect(jobLook({state: 'retrying', pct: 0.42})).toMatchObject({tone: 'wait', head: 'Waiting for the connection · 42%', line: 'it carries on by itself'});
    expect(jobLook({state: 'paused', pct: 0.42, why: 'user'})).toMatchObject({head: 'Paused at 42%', line: 'What is saved stays here — press Resume to carry on'});
    expect(jobLook({state: 'paused', pct: 0, why: 'offline'}).line).toMatch(/carries on by itself the next time Aurora is open with a connection, or press Resume/);
    expect(jobLook({state: 'paused', pct: 0, why: 'offline'}).head).toBe('Paused');
    expect(jobLook({state: 'failed', error: 'no room'})).toEqual({tone: 'bad', head: "Didn't save", line: 'no room', bar: false});
    expect(jobLook({state: 'preparing', pct: 0.1, note: 'converting on the server'})).toMatchObject({tone: 'busy', head: 'Preparing on the server · 10%', line: ''});
    expect(jobLook({state: 'preparing', waiting: true, note: 'waiting for the server — another copy is being made'})).toMatchObject({tone: 'wait', head: 'Waiting for the server', line: 'another copy is being made'});
    expect(jobLook({state: 'saving', pct: 0.5, waitingWifi: true}).head).toBe('Waiting for Wi-Fi · 50%');
    expect(jobLook({state: 'done', sizeBytes: 300 * 1024 ** 2})).toMatchObject({head: 'Saved on this device', line: '300 MB'});
  });
  test('the mark and its words (offlineUi.js)', () => {
    expect(markOf(null)).toBe('none');
    expect(markOf({state: 'done'})).toBe('saved');
    expect(markOf({state: 'saving', waitingWifi: true})).toBe('retrying');
    expect(markWords('none')).toBe('Save to this device');
    expect(markWords('saving', 0.42)).toBe('Saving 42%');
    expect(markWords('preparing', 0, true)).toBe('Waiting for the server');
    expect(markWords('preparing')).toBe('Getting ready');
    expect(markWords('saved')).toBe('Saved on this device');
    expect(markWords('waiting')).toBe("Waiting for the server's copy");
    expect(markWords('failed')).toBe("Didn't save");
  });
  test('the sound: the person’s own, else the original language, else the first; commentary never', () => {
    const sounds = [
      {index: 0, language: 'eng', channels: 6},
      {index: 1, language: 'heb', channels: 2},
      {index: 2, language: 'eng', commentary: true},
      {index: 3, language: 'fre'},
    ];
    expect(defaultSound(sounds, 'he', null)).toBe(1);
    expect(defaultSound(sounds, 'iw', null)).toBe(1);
    expect(defaultSound(sounds, null, 'fr')).toBe(3);
    expect(defaultSound(sounds, 'ja', 'fr')).toBe(3);
    expect(defaultSound(sounds, null, null)).toBe(0);
    expect(soundLabel(sounds[0])).toBe('English · 5.1');
    expect(soundLabel(sounds[1])).toBe('Hebrew');
    expect(soundLabel(sounds[2])).toBe('English · commentary');
    expect(soundLabel({index: 4, language: 'und', title: 'Director'})).toBe('Director');
    expect(soundLabel({index: 4})).toBe('Sound 5');
  });
  test('sizes: an estimate wears “≈”', () => {
    expect(sizeText({sizeBytes: 2.3 * 1024 ** 3, estimated: true})).toBe('≈ 2.3 GB');
    expect(sizeText({sizeBytes: 2.3 * 1024 ** 3, estimated: true, instant: true})).toBe('2.3 GB');
    expect(sizeText({sizeBytes: 0})).toBe('');
  });
  test('Up next among the saved copies', () => {
    const ep = (s: number, e: number, state = 'done') => ({showId: 'sh', season: s, episode: e, state: state as 'done'});
    const all = [ep(1, 1), ep(1, 3), ep(2, 1), ep(1, 2, 'saving'), {showId: 'other', season: 1, episode: 2, state: 'done' as const}];
    expect(nextSaved(all, all[0])).toBe(all[1]);
    expect(nextSaved(all, all[1])).toBe(all[2]);
    expect(nextSaved(all, all[2])).toBeNull();
    expect(nextSaved(all as {showId: string | null; season: number | null; episode: number | null; state: 'done'}[], {showId: null, season: null, episode: null, state: 'done'})).toBeNull();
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
    expect(progressLine(0, 0)).toBe('Downloading…');
    expect(progressLine(21 * 1024 ** 2, 42 * 1024 ** 2)).toBe('Downloading… 50% of 42.0 MB');
    expect(progressLine(5 * 1024 ** 2, 0)).toBe('Downloading… 5.0 MB');
  });
});
