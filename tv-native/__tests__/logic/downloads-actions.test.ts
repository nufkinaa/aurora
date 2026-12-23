// The question before a download is cancelled (downloadsLogic.ts).
import {cancelQuestion} from '../../src/downloadsLogic';

test('the question says what is lost, and that a copy being replaced is safe', () => {
  const q = cancelQuestion({status: 'downloading', progress: 0.42});
  expect(q.body).toBe("It's 42% down. Cancelling throws that away; you can always ask for it again.");
  expect(q.keep).toBe('Keep going');
  expect(cancelQuestion({status: 'approved', progress: 0.42}).body).toBe('You can always ask for it again.');
  expect(cancelQuestion({status: 'downloading', progress: 0}).body).toBe('You can always ask for it again.');
  expect(cancelQuestion({status: 'pending', replaces: {libraryId: 'x'}}).body).toBe('You can always ask for it again. Your copy stays as it was.');
});
