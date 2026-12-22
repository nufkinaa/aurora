// Which bytes the head start asks for (src/playback/ahead.ts).
import {planAhead, readReads, Reads} from '../../src/playback/ahead';
import {applyTuning, TUNING_DEFAULTS} from '../../src/playback/tuning';

const MB = 1048576;
// a film of 1 MB a second, a whole picture every 5 s, its index at the end
const film: Reads = {
  size: 1200 * MB,
  head: 5000,
  index: [1199 * MB, 1199 * MB + 30000],
  rate: MB,
  near: [585, 590, 595, 600, 605].map(t => [t, 5000 + t * MB]),
};
const bytes = (p: {parts: [number, number][]}) => p.parts.reduce((n, [a, b]) => n + b - a, 0);

describe('the bytes a film starts with', () => {
  it('from the beginning: the head and the film after it in one piece, and the index', () => {
    const r = {...film, near: [[0, 5000]] as [number, number][]};
    const p = planAhead(r, 0, 8 * MB);
    expect(p.parts).toHaveLength(2);
    expect(p.parts[0][0]).toBe(0);
    expect(p.parts[1]).toEqual(film.index);
    expect(p.skipped).toEqual([5000, 5000]);
    expect(bytes(p)).toBe(8 * MB);
  });
  it('from the middle: the head, the film from the picture it lands on, the index', () => {
    const p = planAhead(film, 595, 8 * MB);
    expect(p.parts[0]).toEqual([0, 5000 + 65536]);
    expect(p.parts[1][0]).toBe(5000 + 595 * MB);
    expect(p.parts[2]).toEqual(film.index);
    expect(p.skipped).toEqual([5000, 5000 + 595 * MB]);
    expect(bytes(p)).toBeLessThanOrEqual(8 * MB);
  });
  it('between two pictures: from the one before', () => {
    expect(planAhead(film, 603, 8 * MB).parts[1][0]).toBe(5000 + 600 * MB);
  });
  it('a light film: ten seconds, not all the memory', () => {
    const r = {...film, rate: MB / 4};
    expect(bytes(planAhead(r, 595, 8 * MB))).toBeLessThan(3 * MB);
  });
  it('a head too long for the memory leaves room for some film', () => {
    const r = {...film, head: 20 * MB, near: [[600, 700 * MB]] as [number, number][], index: null};
    const p = planAhead(r, 600, 4 * MB);
    expect(p.parts).toEqual([[0, 2 * MB], [700 * MB, 702 * MB]]);
  });
  it('a place that is not known: only the head', () => {
    expect(planAhead({...film, near: []}, 595, 8 * MB)).toEqual({parts: [[0, 5000 + 65536], film.index], skipped: [film.size, film.size]});
  });
  it('never past the end, and no index that would take the memory', () => {
    const r = {...film, size: 20 * MB, index: [0, 5 * MB] as [number, number], near: [[10, 19 * MB]] as [number, number][]};
    expect(planAhead(r, 10, 8 * MB).parts).toEqual([[0, 5000 + 65536], [19 * MB, 20 * MB]]);
  });
});

describe("the server's answer", () => {
  it('as it is', () => {
    expect(readReads({v: 1, reads: film})).toBe(film);
  });
  it('none, or something else: nothing', () => {
    for (const x of [null, {v: 1, reads: null}, {v: 2, reads: film}, {v: 1, reads: {...film, size: 'x'}}, {v: 1, reads: {...film, index: [5, 2]}}, {v: 1, reads: {...film, near: [[1, film.size]]}}]) {
      expect(readReads(x)).toBeNull();
    }
  });
});

describe('the switch', () => {
  it('off, until the server says otherwise', () => {
    expect(TUNING_DEFAULTS).toMatchObject({headStart: false, headStartPageKb: 0, rateSettleMs: 1200});
  });
  it("every number of the server's file is one the app takes", () => {
    const server = jest.requireActual('../../../src/lib/tvtuning.js');
    expect(applyTuning(server)).toEqual({...TUNING_DEFAULTS, ...server});
  });
  it('out of reach: as built', () => {
    expect(applyTuning({headStart: 1, headStartMb: 64, headStartLowRamMb: 0, headStartPageKb: -1, rateSettleMs: 9000})).toEqual(TUNING_DEFAULTS);
  });
});
