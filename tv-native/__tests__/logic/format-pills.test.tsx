// The picture and sound badges on a source row (TV and phone Sources), the
// site's `.src-fmts`: one badge per format the server sent, in its order, and
// the row's words drop the tags the badges already say — unless the list came
// from an older server without `formats`.
import React from 'react';
import TestRenderer from 'react-test-renderer';
import {FormatPills, wordsTags} from '../../src/components/FormatPills';

const texts = (r: TestRenderer.ReactTestRenderer) =>
  r.root.findAll(n => (n.type as unknown) === 'Text').map(n => String(n.props.children));

test('one badge per format, in the order the server sent', () => {
  let r!: TestRenderer.ReactTestRenderer;
  TestRenderer.act(() => {
    r = TestRenderer.create(<FormatPills formats={['Dolby Vision', 'HDR10+', 'Dolby Atmos']} />);
  });
  expect(texts(r)).toEqual(['DOLBY VISION', 'HDR10+', 'DOLBY ATMOS']);
  const label = r.root.findAll(n => n.props.accessibilityLabel)[0].props.accessibilityLabel;
  expect(label).toBe('Formats: Dolby Vision, HDR10+, Dolby Atmos');
});

test('nothing to say, nothing drawn (phone too)', () => {
  for (const formats of [[], null, undefined]) {
    let r!: TestRenderer.ReactTestRenderer;
    TestRenderer.act(() => {
      r = TestRenderer.create(<FormatPills formats={formats} size="phone" />);
    });
    expect(r.toJSON()).toBeNull();
  }
});

test('the words keep only what the badges do not say', () => {
  expect(wordsTags(['DV', 'HDR', 'REMUX', 'Atmos', 'H.265'], ['Dolby Vision', 'HDR10', 'Dolby Atmos'])).toEqual(['REMUX', 'H.265']);
  expect(wordsTags(['BluRay', 'DTS', 'H.264'], [])).toEqual(['BluRay', 'H.264']);
  // an older server: no formats, the words as they always were
  expect(wordsTags(['BluRay', 'Atmos', 'H.265'], undefined)).toEqual(['BluRay', 'Atmos', 'H.265']);
  expect(wordsTags(undefined, ['DTS'])).toEqual([]);
});
