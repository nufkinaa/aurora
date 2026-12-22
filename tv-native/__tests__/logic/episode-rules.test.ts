// The episode rules the website and the TV share (episodeRules.ts).
import {resumePoint} from '../../src/episodeRules';


describe('where a title resumes', () => {
  test('four seconds before where it was left', () => {
    expect(resumePoint({position: 754.6}, 3000)).toBe(750);
  });
  test('left more than a day ago: twenty seconds back, never before the beginning', () => {
    const ago = (h: number) => Date.now() - h * 3600 * 1000;
    expect(resumePoint({position: 754.6, updatedAt: ago(23)}, 3000)).toBe(750);
    expect(resumePoint({position: 754.6, updatedAt: ago(25)}, 3000)).toBe(734);
    expect(resumePoint({position: 15, updatedAt: ago(25)}, 3000)).toBe(0);
    expect(resumePoint({position: 2985, updatedAt: ago(25)}, 3000)).toBeNull();
  });
  test('not within the first ten seconds, not within twenty of the end, not when finished', () => {
    expect(resumePoint({position: 10}, 3000)).toBeNull();
    expect(resumePoint({position: 12}, 3000)).toBe(8);
    expect(resumePoint({position: 2985}, 3000)).toBeNull();
    expect(resumePoint({position: 900, finished: true}, 3000)).toBeNull();
    expect(resumePoint(null, 3000)).toBeNull();
  });
  test('a title with no known length still resumes', () => {
    expect(resumePoint({position: 500}, 0)).toBe(496);
  });
});
