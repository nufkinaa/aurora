// Undo pressed beside the button that did it (the TV): what the message said is no longer true, so it goes at once.
import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {showToast, showUndo, UndoOf, useToasts} from '../../src/toast';

test('Undo takes its own message down, and only that one', () => {
  jest.useFakeTimers();
  let now: string[] = [];
  const Screen = () => {
    now = useToasts().map(t => t.text);
    return null;
  };
  let tree!: renderer.ReactTestRenderer;
  act(() => void (tree = renderer.create(<Screen />)));
  const back = jest.fn();
  let undo!: UndoOf;
  act(() => {
    showToast('Saved');
    undo = showUndo("You won't see it here again", back);
  });
  expect(now).toEqual(['Saved', "You won't see it here again"]);
  act(() => undo.undo());
  expect(now).toEqual(['Saved']);
  expect(back).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
  jest.useRealTimers();
});
