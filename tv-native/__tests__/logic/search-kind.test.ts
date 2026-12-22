// Film or series on a search suggestion (src/searchKind.ts), and what a screen reader hears.
import {kindSpoken, suggestionKind} from '../../src/searchKind';

describe('searchKind', () => {
  test('a title is a film or a series by its type; a person and a genre are neither', () => {
    expect(suggestionKind({kind: 'title', type: 'movie'})).toBe('film');
    expect(suggestionKind({kind: 'title', type: 'show'})).toBe('series');
    expect(suggestionKind({type: 'series'})).toBe('series'); // (an older answer without `kind`)
    expect(suggestionKind({kind: 'person'})).toBeNull();
    expect(suggestionKind({kind: 'genre'})).toBeNull();
  });
  test('the spoken label carries the word; a person or a genre is left as it is', () => {
    expect(kindSpoken('Dune (2021)', 'film')).toBe('Dune (2021), film');
    expect(kindSpoken('Severance (2022)', 'series')).toBe('Severance (2022), series');
    expect(kindSpoken('Tessa · person', null)).toBe('Tessa · person');
  });
});
