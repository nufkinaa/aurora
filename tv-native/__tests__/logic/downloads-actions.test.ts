// How many downloads are where, and the question before one is cancelled (downloadsLogic.ts).
import {cancelQuestion, countLine, downloadCounts} from '../../src/downloadsLogic';

const job = (o: Record<string, unknown>) => ({status: 'downloading', ...o} as never);

test('the question says what is lost, and that a copy being replaced is safe', () => {
  const q = cancelQuestion({label: 'Film', status: 'downloading', progress: 0.42});
  expect(q.title).toBe('Cancel “Film”?');
  expect(q.body).toBe("It's 42% down. Cancelling throws that away; you can always ask for it again.");
  expect(q.keep).toBe('Keep going');
  expect(q.yes).toBe('Cancel the download');
  expect(cancelQuestion({label: 'Film', status: 'approved', progress: 0.42}).body).toBe('You can always ask for it again.');
  expect(cancelQuestion({label: 'Film', status: 'downloading', progress: 0}).body).toBe('You can always ask for it again.');
  expect(cancelQuestion({label: 'Film', status: 'pending', replaces: {libraryId: 'x'}}).body).toBe('You can always ask for it again. Your copy stays as it was.');
});

test('the amount of downloads: this profile, by where they are - a count, no limit in it', () => {
  const list = [
    job({status: 'downloading'}),
    job({status: 'downloading'}),
    job({status: 'done', libraryId: null}), // still being indexed
    job({status: 'approved'}),
    job({status: 'pending'}),
    job({status: 'done', libraryId: 'a'}),
    job({status: 'done', libraryId: 'b'}),
    job({status: 'error'}),
    job({status: 'canceled'}),
  ];
  const c = downloadCounts(list);
  expect(c).toEqual({downloading: 3, queued: 1, waiting: 1, ready: 2, failed: 2});
  expect(countLine(c)).toBe("3 downloading · 1 queued · 1 waiting for approval · 2 ready · 2 didn't make it");
  expect(countLine(downloadCounts([job({status: 'downloading'}), job({status: 'done', libraryId: 'a'})]))).toBe('1 downloading · 1 ready');
  expect(countLine(downloadCounts([]))).toBe('');
});
