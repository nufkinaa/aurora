// The question before a download is cancelled (downloadsLogic.ts).
import {cancelQuestion} from '../../src/downloadsLogic';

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
