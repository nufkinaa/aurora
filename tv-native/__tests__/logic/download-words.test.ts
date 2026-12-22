// What the phone's Play button says while a title downloads (src/detailLogic.ts): the website's Save & watch words, word
// for word, and no line under the button while it runs (the website has none).
// The root test test/download-words-parity.test.js holds these words to the
// website's own source.
import {CARD_WORDS, dlText, jobMark, SAVE_WORDS, saveText} from '../../src/detailLogic';

describe('the Play button while it saves (the website saveState)', () => {
  test('every state, in the website order', () => {
    expect(saveText({status: 'pending', progress: 0})).toBe('Waiting for approval');
    expect(saveText({status: 'approved', progress: 0})).toBe('Queued to download');
    expect(saveText({status: 'downloading', progress: 0.5, phase: 'copying'})).toBe('Almost there…');
    expect(saveText({status: 'downloading', progress: 0, phase: 'finding'})).toBe('Starting download…');
    expect(saveText({status: 'downloading', progress: 0.2, phase: 'starting'})).toBe('Starting download…');
    expect(saveText({status: 'downloading', progress: 0})).toBe('Starting download…');
    expect(saveText({status: 'downloading', progress: 0.42})).toBe('Downloading · 42%');
    expect(saveText({status: 'downloading', progress: 0.42, phase: 'downloading'})).toBe('Downloading · 42%');
  });
  test('the words are the website set, nothing else', () => {
    expect(SAVE_WORDS.pending).toBe('Waiting for approval');
    expect(SAVE_WORDS.approved).toBe('Queued to download');
    expect(SAVE_WORDS.finishing).toBe('Almost there…');
    expect(SAVE_WORDS.starting).toBe('Starting download…');
    expect(SAVE_WORDS.downloading(7)).toBe('Downloading · 7%');
  });
});

describe('an episode card (the website epJobText)', () => {
  test('Requested / Starting / Downloading N%', () => {
    expect(dlText({status: 'pending', progress: 0})).toBe('Requested');
    expect(dlText({status: 'approved', progress: 0})).toBe('Starting');
    expect(dlText({status: 'downloading', progress: 0})).toBe('Starting');
    expect(dlText({status: 'downloading', progress: 0.34})).toBe('Downloading 34%');
    expect(CARD_WORDS.downloading(34)).toBe('Downloading 34%');
    expect(dlText({status: 'downloading', progress: 0.34})).not.toMatch(/sav/i);
  });
});

describe('the job mark keeps its stage', () => {
  test('jobMark copies the phase', () => {
    const a = jobMark({status: 'downloading', progress: 0.99, id: 'j', mine: true, phase: 'downloading'});
    expect(a.phase).toBe('downloading');
    expect(jobMark({status: 'approved'})).toEqual({status: 'approved', progress: 0, id: undefined, mine: false, phase: null});
  });
});
