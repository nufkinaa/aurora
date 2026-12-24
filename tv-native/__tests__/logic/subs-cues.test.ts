// Reading subtitle files and finding the cue on screen (playback/cues.ts).
import {Cue, cuesAt, parseTs, parseVtt} from '../../src/playback/cues';

const cueTextAt = (cues: Cue[] | null, t: number) => cuesAt(cues, t).text;

const BOM = String.fromCharCode(0xfeff);

describe('timestamps', () => {
  test('every shape a track uses', () => {
    expect(parseTs('01:02:03.456')).toBeCloseTo(3723.456, 6);
    expect(parseTs('1:02:03.456')).toBeCloseTo(3723.456, 6);
    expect(parseTs('100:00:00.000')).toBe(360000);
    expect(parseTs('02:03.456')).toBeCloseTo(123.456, 6); // no hours (WebVTT)
    expect(parseTs('00:00:01,500')).toBe(1.5); // SRT comma
    expect(parseTs('00:00:01.5')).toBe(1.5); // short fraction
    expect(parseTs('00:00:01.05')).toBe(1.05);
    expect(parseTs('00:01:02')).toBe(62); // no fraction (broken SRT)
    expect(parseTs(' 00:00:04.000 align:start position:10%')).toBe(4);
  });
  test('not a time', () => {
    expect(parseTs('hello')).toBeNull();
    expect(parseTs('00:00:75.000')).toBeNull();
    expect(parseTs('')).toBeNull();
  });
});

describe('parseVtt', () => {
  test('a clean WebVTT file', () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nHello\n\n00:00:03.000 --> 00:00:04.000\nTwo\nlines\n';
    expect(parseVtt(vtt)).toEqual([
      {start: 1, end: 2.5, text: 'Hello'},
      {start: 3, end: 4, text: 'Two\nlines'},
    ]);
  });

  test('BOM, a titled header, header metadata, X-TIMESTAMP-MAP, NOTE and STYLE blocks, cue ids', () => {
    const vtt = [
      `${BOM}WEBVTT - Hebrew subtitles`,
      'Kind: captions',
      'Language: he',
      'X-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000',
      '',
      'NOTE made by someone',
      'over two lines',
      '',
      'STYLE',
      '::cue { color: yellow }',
      '',
      'intro-1',
      '00:01.000 --> 00:02.000 line:90%',
      'שלום',
      '',
      '2',
      '00:00:03.000 --> 00:00:04.000',
      'עולם',
    ].join('\n');
    expect(parseVtt(vtt)).toEqual([
      {start: 1, end: 2, text: 'שלום'},
      {start: 3, end: 4, text: 'עולם'},
    ]);
  });

  test('CRLF and bare CR line ends', () => {
    expect(parseVtt('WEBVTT\r\n\r\n00:00:01.000 --> 00:00:02.000\r\nA\r\n')).toEqual([{start: 1, end: 2, text: 'A'}]);
    expect(parseVtt('WEBVTT\r\r00:00:01.000 --> 00:00:02.000\rA\r')).toEqual([{start: 1, end: 2, text: 'A'}]);
  });

  test('a raw SRT, as /stream/torrent/sub passes one through (with or without its "WEBVTT" prefix)', () => {
    const srt = `${BOM}1\r\n00:00:01,000 --> 00:00:02,000\r\nFirst\r\n\r\n2\r\n00:00:03,250 --> 00:00:05,000\r\nSecond\r\nline\r\n`;
    const want = [
      {start: 1, end: 2, text: 'First'},
      {start: 3.25, end: 5, text: 'Second\nline'},
    ];
    expect(parseVtt(srt)).toEqual(want);
    expect(parseVtt(`WEBVTT\n\n${srt}`)).toEqual(want);
  });

  test('an SRT whose blank lines went missing', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\nFirst\n2\n00:00:03,000 --> 00:00:04,000\nSecond\n3\n00:00:05,000 --> 00:00:06,000\nThird';
    expect(parseVtt(srt).map(c => c.text)).toEqual(['First', 'Second', 'Third']);
  });

  test('markup, ASS overrides and entities are not drawn', () => {
    const vtt =
      'WEBVTT\n\n00:01.000 --> 00:02.000\n<v Roger><i>Hi</i> &amp; <b>bye</b></v>\n\n' +
      '00:03.000 --> 00:04.000\n{\\an8}Top &lt;3 &rlm;!\n\n' +
      '00:05.000 --> 00:06.000\n<c.yellow>Karaoke</c> <00:05.500>word';
    expect(parseVtt(vtt).map(c => c.text)).toEqual(['Hi & bye', 'Top <3 ‏!', 'Karaoke word']);
  });

  test('ASS / SSA dialogue lines', () => {
    const ass = [
      '[Script Info]',
      'Title: x',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,{\\i1}Hello{\\i0}, world\\Nsecond line',
    ].join('\n');
    expect(parseVtt(ass)).toEqual([{start: 1, end: 2.5, text: 'Hello, world\nsecond line'}]);
  });

  test('out of order, empty and zero-length cues', () => {
    const vtt =
      'WEBVTT\n\n00:00:05.000 --> 00:00:06.000\nB\n\n00:00:01.000 --> 00:00:02.000\nA\n\n' +
      '00:00:07.000 --> 00:00:08.000\n<i></i>\n\n00:00:09.000 --> 00:00:09.000\nzero';
    expect(parseVtt(vtt).map(c => c.text)).toEqual(['A', 'B']);
  });

  test('words that begin with an empty line; one with no words stays none', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\n\nHello\nthere\n\n2\n00:00:03,000 --> 00:00:04,000\n\n\n3\n00:00:05,000 --> 00:00:06,000\n\n1984\n\n';
    expect(parseVtt(srt)).toEqual([
      {start: 1, end: 2, text: 'Hello\nthere'},
      {start: 5, end: 6, text: '1984'},
    ]);
    expect(parseVtt('WEBVTT\n\none\n00:01.000 --> 00:02.000\n\ntwo\n00:03.000 --> 00:04.000\nHi').map(c => c.text)).toEqual(['Hi']);
  });

  // (a colour of its own for each, and each colour's mark alone on its line: "<font …>", "- One", "</font>")
  test('two who speak, with an empty line between them', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\n<font color="#ffff00">\n- One\n</font>\n<font color="#00ffff">\n- Two\n</font>\n\n2\n00:00:03,000 --> 00:00:04,000\nBye\n';
    const want = [
      {start: 1, end: 2, text: '- One\n- Two'},
      {start: 3, end: 4, text: 'Bye'},
    ];
    expect(parseVtt(srt)).toEqual(want);
    expect(parseVtt(srt.replace(/<[^>]*>/g, ''))).toEqual(want);
  });
  test('what follows an empty line and is nobody’s words', () => {
    const vtt = 'WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n\nNOTE from\nsomebody\n\n00:75.000 --> 01:20.000\nNo such time\n\nintro-2\n00:03.000 --> 00:04.000\nBye\n\n7\n';
    expect(parseVtt(vtt).map(c => c.text)).toEqual(['Hello', 'Bye']);
  });

  // (Android goes by the first letter of each line)
  test('a Hebrew line that begins with a Latin word is marked right to left, in a Hebrew file only', () => {
    const file = (...texts: string[]) => `WEBVTT\n\n${texts.map((t, i) => `00:0${i}.000 --> 00:0${i}.900\n${t}\n`).join('\n')}`;
    const read = (...texts: string[]) => parseVtt(file(...texts)).map(c => c.text);
    expect(read('FBI, פתחו את הדלת!', '- OK, הולכים.\n- לאן?', 'שלום, John', 'Hello', '3 דקות', '\u200FCIA כאן')).toEqual([
      '\u200FFBI, פתחו את הדלת!',
      '\u200F- OK, הולכים.\n- לאן?',
      'שלום, John',
      'Hello',
      '3 דקות',
      '\u200FCIA כאן',
    ]);
    expect(read('He said שלום to me', 'And left', 'For good')[0]).toBe('He said שלום to me');
  });

  // (what ffmpeg makes of an .ass track: two shapes, then a sign of two lines in two layers)
  test('the signs of a cartoon: no shapes, and each line once', () => {
    const at = (n: number, text: string) => `00:0${n}.000 --> 00:0${n + 1}.000\n${text}\n`;
    const vtt = ['WEBVTT\n', at(1, 'm 0 0 l 1280 0 1280 720 0 720'), at(1, 'm 28.13 0 b 28.13 0 25.2 5.67 -23.6 7.3 l 0 0'), at(1, 'THE CLUB'), at(1, 'Open'), at(1, 'THE CLUB'), at(1, 'Open'), at(2, 'THE CLUB'), at(3, 'm 5 5')].join('\n');
    const cues = parseVtt(vtt);
    expect(cueTextAt(cues, 1.5)).toBe('THE CLUB\nOpen');
    expect(cues.map(c => c.text)).toEqual(['THE CLUB', 'Open', 'THE CLUB', 'm 5 5']);
  });

  test('nothing to read', () => {
    expect(parseVtt('')).toEqual([]);
    expect(parseVtt('WEBVTT\n\n')).toEqual([]);
    expect(parseVtt('<html>502 Bad Gateway</html>')).toEqual([]);
    expect(parseVtt(undefined as unknown as string)).toEqual([]);
  });
});

describe('the cue on screen', () => {
  const cues = parseVtt(
    'WEBVTT\n\n00:01.000 --> 00:03.000\none\n\n00:05.000 --> 00:07.000\ntwo\n\n00:06.000 --> 00:08.000\nthree\n\n00:20.000 --> 00:21.000\nfour',
  );
  test('before, inside, in a gap, at the end boundary, after', () => {
    expect(cueTextAt(cues, 0.5)).toBe('');
    expect(cueTextAt(cues, 1)).toBe('one');
    expect(cueTextAt(cues, 2.99)).toBe('one');
    expect(cueTextAt(cues, 3)).toBe('');
    expect(cueTextAt(cues, 4)).toBe('');
    expect(cueTextAt(cues, 25)).toBe('');
  });
  test('two cues at once are both shown, in order', () => {
    expect(cueTextAt(cues, 6.5)).toBe('two\nthree');
    expect(cueTextAt(cues, 7.5)).toBe('three');
  });
  test('and till when: its own end, the next one, or never', () => {
    expect([0, 1, 5, 6.5, 7.5, 12, 30].map(t => cuesAt(cues, t).till)).toEqual([1, 3, 6, 7, 8, 20, Infinity]);
  });
  test('stateless: a delay nudge or a seek either way lands on the right cue at once', () => {
    const delayed = (clock: number, delay: number) => cueTextAt(cues, clock - delay);
    expect(delayed(20.5, 0)).toBe('four');
    expect(delayed(20.5, 15)).toBe('two'); // +15 s later: back to "two"
    expect(delayed(20.5, 0)).toBe('four'); // and forward again
    expect(delayed(2, -18.5)).toBe('four');
    expect(cueTextAt(cues, 1.5)).toBe('one');
  });
  test('no cues', () => {
    expect(cueTextAt(null, 3)).toBe('');
    expect(cueTextAt([], 3)).toBe('');
    expect(cueTextAt(cues, NaN)).toBe('');
  });
  test('a long track', () => {
    const many = Array.from({length: 2000}, (_, i) => ({start: i * 3, end: i * 3 + 2, text: `c${i}`}));
    expect(cueTextAt(many, 3 * 1234 + 1)).toBe('c1234');
    expect(cueTextAt(many, 3 * 1234 + 2.5)).toBe('');
  });
});
