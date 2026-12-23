// The small poster of a line in "What you've watched" (components/SmallPoster.tsx): its picture, the server's
// other one, and the letters of its name; never an empty box.
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
jest.mock('react-native', () => jest.requireActual('./rn-stub.js'));
jest.mock('../../src/api', () => ({artSrc: (p?: string) => ({src: p ? {uri: p} : null})}));
import SmallPoster from '../../src/components/SmallPoster';

const draw = (of: object, picture: string | null) => {
  let t!: TestRenderer.ReactTestRenderer;
  act(() => void (t = TestRenderer.create(<SmallPoster of={of as never} picture={picture} width={30} style={{}} />)));
  const all = (type: string) => t.root.findAll(n => (n.type as unknown) === type);
  return {picture: () => all('Image')[0]?.props.source.uri, letters: () => all('Text')[0]?.props.children, fails: () => act(() => all('Image')[0].props.onError())};
};

test('a picture that does not come: the other one, then the first letters of the name', () => {
  const p = draw({title: 'The Wire', type: 'show', imdbId: 'tt0306414', year: 2002}, '/img/a');
  expect([p.picture(), p.letters()]).toEqual(['/img/a', undefined]);
  p.fails();
  expect(p.picture()).toBe('/img/poster/tt0306414?type=show&t=The%20Wire&y=2002');
  p.fails();
  expect([p.picture(), p.letters()]).toEqual([undefined, 'TW']);
});
test('no picture is known: the other one at once; a title nobody knows: the letters', () => {
  expect(draw({title: 'Dune', type: 'movie', imdbId: 'tt1160419'}, null).picture()).toBe('/img/poster/tt1160419?type=movie&t=Dune');
  expect(draw({title: 'holiday 2019'}, null).letters()).toBe('H2');
});
