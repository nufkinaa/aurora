// Room on the line for 5.1 (src/playback/lineRoom.ts; streaming round 3).
import {FillIn, SURROUND_EXTRA_KBPS, fillKbpsOf, fillStep, filmKbpsOf, roomForSurround, streamKbpsOf} from '../../src/playback/lineRoom';

describe('room for 5.1', () => {
  test('never measured: yes (as the website)', () => {
    expect(roomForSurround(null, 2937)).toBe(true);
  });
  test('the film and the extra 288k twice over', () => {
    const film = 2937;
    const need = 2 * (film + SURROUND_EXTRA_KBPS);
    expect(roomForSurround(need, film)).toBe(true);
    expect(roomForSurround(need - 1, film)).toBe(false);
    expect(roomForSurround(3000, film)).toBe(false); // the 3 Mbit/s line of the Mi TV pass
    expect(roomForSurround(100000, film)).toBe(true); // the TV's own storage
  });
  test('a film of unknown rate counts as 5 Mbit/s', () => {
    expect(roomForSurround(10000, null)).toBe(false);
    expect(roomForSurround(10600, 0)).toBe(true);
  });
  test("a film's rate from its size and length", () => {
    expect(filmKbpsOf({sizeBytes: 22035000, duration: 60})).toBeCloseTo(2938, 0);
    expect(filmKbpsOf({sizeBytes: 0, duration: 60})).toBe(0);
    expect(filmKbpsOf(null)).toBe(0);
  });
});

describe('the line, from how fast a source fills its buffer', () => {
  const base: FillIn = {now: 10000, edge: 2, cur: 0, armedAt: 8000, filmKbps: 3000};
  test('a thin line: the edge moves at the line / the film', () => {
    // 3000 kbit/s line, 3000 kbit/s film: the edge moves 1 s per s while 1 s per s plays
    let r = fillStep(null, base);
    expect(r.kbps).toBeNull();
    for (let s = 1; s <= 20; s++) {
      r = fillStep(r.fill, {...base, now: 10000 + s * 1000, edge: 2 + s, cur: s * 0.9});
      if (r.kbps != null) {
        expect(s).toBe(20); // never full: measured at the longest window
        expect(r.kbps).toBe(3000);
      }
    }
    expect(r.fill?.done).toBe(true);
  });
  test('a faster line: measured once the buffer is full', () => {
    let r = fillStep(null, base);
    let got: number | null = null;
    for (let s = 1; s <= 20 && got == null; s++) {
      r = fillStep(r.fill, {...base, now: 10000 + s * 1000, edge: 2 + s * 4, cur: s});
      got = r.kbps;
    }
    expect(got).toBe(12000); // 4 s of film a second x 3000 kbit/s
  });
  test('already full at the first event: a fast line (a lower bound)', () => {
    const r = fillStep(null, {...base, now: 10000, edge: 50, cur: 1});
    expect(r.kbps).toBe(73500); // 49 s of film in 2 s since the source was handed over
    expect(fillStep(r.fill, {...base, now: 15000, edge: 55, cur: 6}).kbps).toBeNull(); // once per source
  });
  test('…and an hour into the film that hour did not come over the line', () => {
    // fifty seconds of film in ten: five times the film, and not 365 times
    const r = fillStep(null, {...base, now: 18000, edge: 3650, cur: 3600});
    expect(r.kbps).toBe(15000);
    expect(roomForSurround(r.kbps, 9000)).toBe(true); // (a heavy film's own rule)
    expect(roomForSurround(fillStep(null, {...base, now: 38000, edge: 3650, cur: 3600}).kbps, 3000)).toBe(false);
  });
  test('a seek starts the window again', () => {
    let r = fillStep(null, base);
    r = fillStep(r.fill, {...base, now: 12000, edge: 4, cur: 2});
    r = fillStep(r.fill, {...base, now: 13000, edge: 610, cur: 600});
    expect(r.fill?.t0).toBe(13000);
    expect(r.kbps).toBeNull();
  });
  test('no film rate: nothing is measured', () => {
    expect(fillStep(null, {...base, filmKbps: 0, edge: 50}).kbps).toBeNull();
  });
});

describe('what a rate is of', () => {
  const film = {sizeBytes: 8e9, duration: 6400}; // 10,000 kbit/s
  test('a lighter picture is measured by its own ceiling: 5.1 stays where the line carries that', () => {
    expect(streamKbpsOf('copy', film)).toBe(10000);
    expect(streamKbpsOf('h264-480', film)).toBe(1000);
    expect(roomForSurround(4000, streamKbpsOf('copy', {...film, duration: 16000}))).toBe(false); // 4,000 kbit/s
    expect(roomForSurround(4000, streamKbpsOf('h264-480', film))).toBe(true);
  });
  test('a picture made anew is as heavy as the server makes it, not as the film: its 5.1 is asked for as before', () => {
    const heavy = {...film, sizeBytes: 48e9}; // 60,000 kbit/s
    expect(streamKbpsOf('h264', heavy)).toBe(10000);
    expect(streamKbpsOf('h264', {...film, sizeBytes: 24e8})).toBe(3000);
    expect(streamKbpsOf('h264', {duration: 6400})).toBe(0);
    for (const dolby of [false, true]) expect(roomForSurround(4000, streamKbpsOf('h264', heavy), dolby)).toBe(true);
  });
  test('a big film keeps its 5.1 on any line: next to it the extra is nothing', () => {
    expect(roomForSurround(12000, 25000, true)).toBe(true);
    expect(roomForSurround(12000, 8000, true)).toBe(false);
  });
  test('an encode comes as fast as it is made: the line is not measured by it', () => {
    expect(fillKbpsOf(null, film)).toBe(10000);
    expect(fillKbpsOf('copy', film)).toBe(10000);
    expect(fillKbpsOf('h264', film)).toBe(0);
    expect(fillKbpsOf('h264-720', film)).toBe(0);
  });
});
