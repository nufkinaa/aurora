// The phone app's ONE set of controls (2026-12-11, "can we make the btns the
// same across everything … And android of course"): the numbers every button
// reads (theme.ts BTN, CTL, TAB_WORD), the states of the shared buttons
// (ui/Buttons.tsx), a tab as a word (ui/WordTabs.tsx), which word of the tab
// bar is lit on a pushed page (ui/whereAmI.ts) and what Back does on a tab
// (tabBack.ts).
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';

jest.mock('react-native', () => ({
  ...jest.requireActual('./rn-stub.js'),
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  ActivityIndicator: 'ActivityIndicator',
}));
jest.mock('react-native-safe-area-context', () => ({useSafeAreaInsets: () => ({top: 24, bottom: 24, left: 0, right: 0})}));
jest.mock('react-native-svg', () => ({__esModule: true, default: 'Svg', Svg: 'Svg', Path: 'Path', Circle: 'Circle'}));
jest.mock('../../src/phone/ui/Icon', () => 'Icon');
jest.mock('../../src/phone/ui/GlassRim', () => 'GlassRim');
jest.mock('../../src/telemetry', () => ({uiHit: jest.fn()}));
jest.mock('../../src/trail', () => ({trail: jest.fn()}));

import {StyleSheet} from 'react-native';
import {BTN, colors, CTL, CTL_ON, DISABLED, E, SLAB, TAB_WORD} from '../../src/phone/theme';
import {ChipButton, GlassButton, PickerChip, PrimaryButton, QuietButton} from '../../src/phone/ui/Buttons';
import {OnPane} from '../../src/phone/ui/Surface';
import WordTabs from '../../src/phone/ui/WordTabs';
import {SheetButtons} from '../../src/phone/ui/Sheet';
import {isUnderMore, MORE_PLACES} from '../../src/phone/ui/whereAmI';
import {backOnTab} from '../../src/phone/tabBack';

const flat = (st: unknown) => StyleSheet.flatten(st as never) as Record<string, any>;
const render = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r;
};
const press = (r: TestRenderer.ReactTestRenderer) => r.root.findByType('Pressable' as never);
// (Tap gives Pressable a function of its pressed state)
const styleOf = (r: TestRenderer.ReactTestRenderer, pressed = false) => flat(press(r).props.style({pressed}));
const words = (r: TestRenderer.ReactTestRenderer) => r.root.findAllByType('Text' as never);

describe('the numbers (theme.ts)', () => {
  test("one scale: 48 / 40 / 34 tall, 16 / 14.4 / 13.6 words, one weight - the website's --btn-pad-* / --btn-fs-*", () => {
    expect([BTN.L.h, BTN.M.h, BTN.S.h]).toEqual([48, 40, 34]);
    expect([BTN.L.font, BTN.M.font, BTN.S.font]).toEqual([16, 14.4, 13.6]);
    expect([BTN.L.pad, BTN.M.pad, BTN.S.pad]).toEqual([24, 18, 16]);
    expect(BTN.weight).toBe('700');
    // a height is the website's padding plus its 1.5 line (12+24+12, 9+21.6+9, 7+20.4+7), to the dp
    expect(Math.round(2 * 12 + 16 * 1.5)).toBe(BTN.L.h);
    expect(Math.round(2 * 9 + 14.4 * 1.5)).toBe(BTN.M.h);
    expect(Math.round(2 * 7 + 13.6 * 1.5)).toBe(BTN.S.h);
  });
  test("a pane in the page is the dark slab (the website's --g-fill-slab), not a white veil", () => {
    expect(SLAB).toBe('rgba(10,10,14,0.67)');
    expect(colors.glass).toBe(SLAB);
  });
  test('one material: a deep tint on the page, a deeper one on a pane - never a white veil', () => {
    expect(CTL.page).toBe(E.chrome); // what floats over a picture and what stands on the page are one glass
    expect(CTL.on).toBe('rgba(6,5,18,0.42)'); // the website's --g-fill-on
    for (const c of [CTL.page, CTL.on, CTL.in]) expect(c).not.toMatch(/^rgba\(255, ?255, ?255/);
    expect(CTL.page).not.toBe(CTL.on);
  });
  test('one chosen filter (the violet capsule with its own line) and a disabled control at 40 %', () => {
    expect(CTL_ON.backgroundColor).toBe('rgba(139,123,255,0.24)'); // --ge-well
    expect(CTL_ON.borderTopColor).toBe('rgba(196,186,255,0.34)'); // --ge-well-edge
    expect(new Set([CTL_ON.borderTopColor, CTL_ON.borderLeftColor, CTL_ON.borderRightColor, CTL_ON.borderBottomColor]).size).toBe(1);
    expect(DISABLED).toBe(0.4);
  });
  test('a tab is a word: the quieter rest, the white one, a 16 x 3 mark', () => {
    expect(TAB_WORD.rest).toBe('rgba(255,255,255,0.68)'); // --tab-rest, in the page
    expect(TAB_WORD.barRest).toBe('rgba(255,255,255,0.82)'); // …and in a phone's tab bar, over posters
    expect(TAB_WORD.on).toBe('#ffffff');
    expect([TAB_WORD.markW, TAB_WORD.markH]).toEqual([16, 3]);
  });
});

describe('the shared buttons (ui/Buttons.tsx)', () => {
  test('the white pill and the glass pill come in the three sizes', () => {
    for (const [props, z] of [[{}, BTN.L], [{small: true}, BTN.M], [{size: 'S'}, BTN.S]] as const) {
      for (const B of [PrimaryButton, GlassButton]) {
        const r = render(<B label="Go" {...(props as object)} />);
        const st = styleOf(r);
        expect(st.height).toBe(z.h);
        expect(st.paddingHorizontal).toBe(z.pad);
        expect(st.borderRadius).toBe(999);
        const w = flat(words(r)[0].props.style);
        expect(w.fontSize).toBe(z.font);
        expect(w.fontWeight).toBe('700');
      }
    }
  });
  test('pressed: the same 0.97 press-in on every button; the ripple stays inside the shape', () => {
    const r = render(<GlassButton label="Go" />);
    expect(styleOf(r, true).transform).toEqual([{scale: 0.97}]);
    expect(styleOf(r).transform).toBeUndefined();
    expect(styleOf(r).overflow).toBe('hidden');
    expect(press(r).props.android_ripple.borderless).toBe(false);
  });
  test('disabled: 40 %, not pressable, and said to a screen reader', () => {
    for (const B of [PrimaryButton, GlassButton, ChipButton, QuietButton]) {
      const r = render(<B label="Go" disabled />);
      expect(styleOf(r).opacity).toBe(0.4);
      expect(press(r).props.disabled).toBe(true);
      expect(press(r).props.accessibilityState.disabled).toBe(true);
    }
  });
  test("busy with an icon: the spinner takes the icon's box, the word stays - nothing changes width", () => {
    const idle = render(<PrimaryButton label="Send" icon={'send' as never} />);
    const busy = render(<PrimaryButton label="Send" icon={'send' as never} busy />);
    const box = (r: TestRenderer.ReactTestRenderer) => flat(r.root.findAllByType('View' as never)[0].props.style);
    expect(box(busy)).toEqual(box(idle));
    expect(busy.root.findAllByType('ActivityIndicator' as never)).toHaveLength(1);
    expect(busy.root.findAllByType('Icon' as never)).toHaveLength(0);
    expect(flat(words(busy)[0].props.style).opacity).toBeUndefined();
    expect(press(busy).props.disabled).toBe(true);
    expect(press(busy).props.accessibilityState.busy).toBe(true);
  });
  test('busy with no icon: the word keeps its room (unseen) and the spinner stands over it', () => {
    const r = render(<GlassButton label="Turn on" busy />);
    expect(words(r)[0].props.children).toBe('Turn on');
    expect(flat(words(r)[0].props.style).opacity).toBe(0);
    expect(r.root.findAllByType('ActivityIndicator' as never)).toHaveLength(1);
  });
  test("the glass pill and the chip take the page's tint, and the pane's inside a pane", () => {
    for (const B of [GlassButton, ChipButton]) {
      expect(styleOf(render(<B label="x" small />)).backgroundColor).toBe(CTL.page);
      expect(styleOf(render(<OnPane><B label="x" small /></OnPane>)).backgroundColor).toBe(CTL.on);
      expect(styleOf(render(<B label="x" small on />)).backgroundColor).toBe(CTL.on);
    }
    expect(styleOf(render(<PickerChip label="Genre" value="All" />)).backgroundColor).toBe(CTL.page);
    // the one that floats over a picture is the page's glass wherever it is said to stand
    expect(styleOf(render(<OnPane><GlassButton label="Details" float /></OnPane>)).backgroundColor).toBe(E.chrome);
  });
  test('a chip is 40 tall under a finger; the chosen filter is the violet capsule with a white word', () => {
    const off = render(<ChipButton label="Unwatched" />);
    const on = render(<ChipButton label="Unwatched" active />);
    expect(styleOf(off).height).toBe(40);
    expect(styleOf(on).backgroundColor).toBe(CTL_ON.backgroundColor);
    expect(styleOf(on).borderBottomColor).toBe(CTL_ON.borderBottomColor);
    expect(flat(words(on)[0].props.style).color).toBe('#ffffff');
    expect(press(on).props.accessibilityState).toEqual({selected: true});
    expect(press(off).props.accessibilityState).toEqual({selected: false});
  });
  test('one of several / a switch of its own: said as radio or checkbox, and the chosen one carries a tick', () => {
    const on = render(<ChipButton label="720p" role="radio" active />);
    const off = render(<ChipButton label="1080p" role="radio" />);
    expect(press(on).props.accessibilityRole).toBe('radio');
    expect(press(on).props.accessibilityState).toEqual({checked: true});
    expect(on.root.findAllByType('Icon' as never).map(i => i.props.name)).toEqual(['check']);
    expect(off.root.findAllByType('Icon' as never)).toHaveLength(0);
    expect(press(render(<ChipButton label="Always" role="checkbox" />)).props.accessibilityRole).toBe('checkbox');
  });
  test('a danger button is the same glass with a red word, never a red fill', () => {
    const r = render(<GlassButton label="Cancel - keep this copy" danger />);
    expect(flat(words(r)[0].props.style).color).toBe(colors.danger);
    expect(styleOf(r).backgroundColor).toBe(CTL.page);
  });
  test('a quiet word has a 44 dp press and no body', () => {
    const r = render(<QuietButton label="Not now" />);
    expect(styleOf(r).minHeight).toBe(44);
    expect(styleOf(r).backgroundColor).toBeUndefined();
  });
  test("a sheet's buttons are stacked, 8 apart, each as wide as the sheet", () => {
    const r = render(
      <SheetButtons>
        <PrimaryButton label="Join" />
        <QuietButton label="Cancel" />
      </SheetButtons>,
    );
    const box = flat(r.root.findAllByType('View' as never)[0].props.style);
    expect(box.flexDirection).toBeUndefined(); // a column
    expect(box.gap).toBe(8);
    expect(box.alignSelf).toBe('stretch');
    expect(r.root.findAllByType('Pressable' as never).map(p => p.props.accessibilityLabel)).toEqual(['Join', 'Cancel']); // the main one first: on top
  });
});

describe('a tab is a word (ui/WordTabs.tsx)', () => {
  const tabs = [
    {key: 1, label: 'Season 1'},
    {key: 2, label: 'Season 2', note: ' · 3', noteColor: '#6ee7b7'},
  ];
  test('the chosen word is white with its mark; the others are quieter with none - and no capsule on either', () => {
    const r = render(<WordTabs tabs={tabs} value={2} onChange={() => {}} />);
    const items = r.root.findAllByType('Pressable' as never);
    expect(items.map(i => i.props.accessibilityRole)).toEqual(['tab', 'tab']);
    expect(items.map(i => i.props.accessibilityState.selected)).toEqual([false, true]);
    // each word's mark is the View right after its press area, in the same cell
    const marks = r.root.findAllByType('View' as never).filter(v => v.props.pointerEvents === 'none').map(v => flat(v.props.style));
    expect(marks).toHaveLength(items.length);
    const look = items.map((i, k) => ({
      word: flat(i.findAllByType('Text' as never)[0].props.style).color,
      mark: marks[k].opacity,
      body: flat(i.props.style({pressed: false})).backgroundColor,
      border: flat(i.props.style({pressed: false})).borderWidth,
    }));
    expect(look[0]).toEqual({word: TAB_WORD.rest, mark: 0, body: undefined, border: undefined});
    expect(look[1]).toEqual({word: TAB_WORD.on, mark: undefined, body: undefined, border: undefined});
    // the ripple stays inside the word's round press area; the mark (with its glow) is outside it
    expect(flat(items[0].props.style({pressed: false})).overflow).toBe('hidden');
    expect(items[0].findAllByType('View' as never)).toHaveLength(0);
    // a tab never changes its own style (only its word's colour and its mark's opacity)
    expect(flat(items[0].props.style({pressed: false}))).toEqual(flat(items[1].props.style({pressed: false})));
  });
  test('a word is 44 dp tall under a finger and a press picks it', () => {
    const onChange = jest.fn();
    const r = render(<WordTabs tabs={tabs} value={1} onChange={onChange} />);
    const items = r.root.findAllByType('Pressable' as never);
    expect(flat(items[0].props.style({pressed: false})).minHeight).toBe(44);
    act(() => items[1].props.onPress({}));
    expect(onChange).toHaveBeenCalledWith(2);
  });
  test("the row is drawn back by a word's side room, so the first word starts on the page's edge", () => {
    const row = (el: React.ReactElement) => flat(render(el).root.findAllByType('View' as never).find(v => v.props.accessibilityRole === 'tablist')!.props.style);
    expect(row(<WordTabs tabs={tabs} value={1} onChange={() => {}} />).marginLeft).toBe(-14);
    // no gap between two words: their own side room is the press area (no dead strip)
    expect(row(<WordTabs tabs={tabs} value={1} onChange={() => {}} />).gap).toBeUndefined();
    expect(row(<WordTabs tabs={tabs} value={1} onChange={() => {}} trailing />).marginLeft).toBeUndefined();
  });
});

describe('where you are (ui/whereAmI.ts) and Back on a tab (tabBack.ts)', () => {
  test('a place reached through More lights More; a title page keeps its tab', () => {
    expect(isUnderMore(['Home'])).toBe(false);
    expect(isUnderMore(['Home', 'Detail'])).toBe(false);
    expect(isUnderMore(['Home', 'Detail', 'Sources'])).toBe(false);
    for (const place of ['Calendar', 'Settings', 'Downloads', 'WhatsNew', 'Household', 'Remote', 'PairTv', 'GroupPick', 'Taste', 'Wrapped', 'Pick']) expect(isUnderMore(['Home', place])).toBe(true);
    // what was opened FROM one of More's places is still under More
    expect(isUnderMore(['Home', 'Calendar', 'Detail'])).toBe(true);
    expect(isUnderMore(['Home', 'Settings', 'EditProfile'])).toBe(true);
    // …and More's places opened from a title page stay under that title's tab
    expect(isUnderMore(['Home', 'Detail', 'Downloads'])).toBe(false);
    expect(isUnderMore(null)).toBe(false);
    expect(MORE_PLACES.has('Detail')).toBe(false);
    expect(MORE_PLACES.has('Player')).toBe(false);
  });
  test('Back on a tab goes Home first; only Home leaves the app', () => {
    expect(backOnTab('home')).toBe('leave');
    for (const t of ['movies', 'shows', 'list', 'search'] as const) expect(backOnTab(t)).toBe('home');
  });
});
