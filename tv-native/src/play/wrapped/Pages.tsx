// The pages of Wrapped. A page is laid out whole from the start and each piece comes in at its beat, so
// nothing on it ever jumps; calm hands it the last beat at once. The screen keeps the clock (screens/Wrapped.tsx).
import React, {useEffect, useMemo, useState} from 'react';
import {Animated, Image, StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {artPath, artPx, imgSrc} from '../../api';
import theme from '../../theme';
import {EASE, LINEAR, SPRING, tween, useValue} from '../anim';
import Odometer from '../Odometer';
import {GLOW_SRC, Star} from '../Star';
import {boxOf, edgeAt, Look} from './look';
import {STARLIGHT} from './Stage';
import type {Award} from '../wrappedRules';
import {lineBox, Page, Place, STAMP, Story} from './story';

const {colors, radius, spacing, track} = theme;
const QUIET = 'rgba(226,222,255,0.17)';

// ---------- arriving ----------
type Coming = {on: boolean; calm: boolean; delay?: number};
/** 0 until `on`, then once to 1. */
const useCome = ({on, calm, delay = 0}: Coming, ms = 520, easing = EASE) => {
  const v = useValue(on && calm ? 1 : 0);
  useEffect(() => {
    if (!on || calm) return v.setValue(on ? 1 : 0);
    const run = tween(v, 1, ms, {delay, easing});
    run.start();
    return () => run.stop();
  }, [on, calm, ms, delay, easing, v]);
  return v;
};
/** Comes up into its place. */
export function Come({style, children, ...coming}: Coming & {style?: StyleProp<ViewStyle>; children: React.ReactNode}) {
  const v = useCome(coming);
  return <Animated.View style={[style, {opacity: v, transform: [{translateY: v.interpolate({inputRange: [0, 1], outputRange: [14, 0]})}]}]}>{children}</Animated.View>;
}
/** A column that grows out of its foot. */
function Column({width, height, style, ...coming}: Coming & {width: number; height: number; style: ViewStyle}) {
  const v = useCome(coming, 700);
  return (
    <View style={{width, height, overflow: 'hidden'}}>
      <Animated.View style={[{width, height, borderTopLeftRadius: radius.s, borderTopRightRadius: radius.s}, style, {transform: [{translateY: v.interpolate({inputRange: [0, 1], outputRange: [height, 0]})}]}]} />
    </View>
  );
}
/** A bar that fills to `to` (0 to 1), in the track's colours or in white. */
function Fill({to, width, height, white, ms = 900, ...coming}: Coming & {to: number; width: number; height: number; white?: boolean; ms?: number}) {
  const v = useCome(coming, ms, white ? LINEAR : EASE);
  const far = width * Math.max(0.02, Math.min(1, to));
  const box = {width, height, borderRadius: height / 2};
  return (
    <View style={[box, styles.track]}>
      <Animated.View style={[box, styles.cut, {transform: [{translateX: v.interpolate({inputRange: [0, 1], outputRange: [-width, far - width]})}]}]}>
        <Animated.View style={[box, white ? styles.white : styles.colours, {transform: [{translateX: v.interpolate({inputRange: [0, 1], outputRange: [width, width - far]})}]}]} />
      </Animated.View>
    </View>
  );
}

// ---------- pictures ----------
type Dot = {x: number; y: number; size: number};
/** Stars lit one after the other, each joined to those before it. */
function Sign({dots, lines, step, width, height, ...coming}: Coming & {dots: Dot[]; lines: [number, number][]; step: number; width: number; height: number}) {
  const POP = 420;
  const total = Math.max(1, (dots.length - 1) * step + POP);
  const t = useCome(coming, total, LINEAR);
  const lit = (i: number) => t.interpolate({inputRange: [(i * step) / total, (i * step + POP) / total], outputRange: [0, 1], extrapolate: 'clamp'});
  return (
    <View style={{width, height}}>
      {lines.map(([a, b], i) => {
        const l = lineBox(dots[a], dots[b]);
        return <Animated.View key={`l${i}`} style={[styles.join, {left: l.cx - l.len / 2, top: l.cy - 0.75, width: l.len, opacity: lit(Math.max(a, b)), transform: [{rotate: `${l.deg.toFixed(1)}deg`}]}]} />;
      })}
      {dots.map((d, i) => {
        const halo = d.size * 6;
        return (
          <Animated.View key={i} style={[styles.dot, {left: d.x - halo / 2, top: d.y - halo / 2, width: halo, height: halo, opacity: lit(i)}]}>
            <Image source={GLOW_SRC} fadeDuration={0} style={[styles.halo, {width: halo, height: halo}]} />
            <View style={[styles.white, {width: d.size, height: d.size, borderRadius: d.size / 2}]} />
          </Animated.View>
        );
      })}
    </View>
  );
}

/** Every night a star, the best streak joined up. */
const Nights = React.memo(function NightsView({s, on, calm, width, height}: Coming & {s: Story; width: number; height: number}) {
  const {stars, con} = s.sky;
  const max = Math.max(1, ...stars.map(n => n.m));
  const size = (m: number) => 2 + 3.4 * Math.sqrt(m / max);
  // (a very long year is thinned, never the streak)
  const every = Math.ceil(stars.length / 300);
  const dots = con.map(c => ({x: c.x * width, y: c.y * height, size: size(stars[c.i].m) * 1.3}));
  return (
    <View style={{width, height}}>
      <View style={StyleSheet.absoluteFill} renderToHardwareTextureAndroid>
        {stars.map((n, i) =>
          n.streak || i % every === 0 ? (
            <View key={i} style={[styles.far, {left: n.x * width, top: n.y * height, width: size(n.m), height: size(n.m)}]} />
          ) : null,
        )}
      </View>
      <Sign on={on} calm={calm} dots={dots} lines={dots.slice(1).map((_, i) => [i, i + 1])} step={1700 / Math.max(1, dots.length)} width={width} height={height} />
    </View>
  );
});

const ICONS: Record<string, string> = {
  flame: 'M12 3c1 3-1 4.3-2.5 6.2C8 11 7 12.3 7 14.5a5 5 0 0 0 10 0c0-2-1-3.5-2-5-.5 1.5-1 2-2 2.5.5-3 0-6.5-1-9z',
  door: 'M6 21V4h12v17M3.5 21h17M14.5 12.5v.01',
  loop: 'M17 3l3 3-3 3M4 11V9.5A3.5 3.5 0 0 1 7.5 6H20M7 21l-3-3 3-3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H4',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  flag: 'M5.5 21V4h12l-2 4 2 4h-12',
  plate: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9z',
  sofa: 'M5 11V8.5A2.5 2.5 0 0 1 7.5 6h9A2.5 2.5 0 0 1 19 8.5V11M5 11a2 2 0 0 0-2 2v5h18v-5a2 2 0 0 0-4 0v1.5H7V13a2 2 0 0 0-2-2z',
};

const pictureOf = (t: Place | undefined, width: number) => (t?.poster ? imgSrc(artPath(t.poster, artPx(width)) || t.poster) : null);
/** The pictures of all that will stand on the planet (Standing). */
export const picturesOf = ({top}: Story, {stand}: Look) => [pictureOf(top[0], stand.top), pictureOf(top[0], stand.first), pictureOf(top[1], stand.side), pictureOf(top[2], stand.side)];

function Poster({t, width}: {t: Place; width: number}) {
  const [lost, setLost] = useState(false);
  const src = lost ? null : pictureOf(t, width);
  // (the letter is for a title with no picture, not for one still on its way)
  return (
    <View style={[styles.poster, {width, height: width * 1.5}]}>
      {src ? (
        <Image source={src} fadeDuration={0} style={StyleSheet.absoluteFill} onError={() => setLost(true)} />
      ) : (
        <Text style={[styles.letter, {fontSize: width * 0.42, lineHeight: width * 0.5}]} allowFontScaling={false}>
          {[...t.name][0]}
        </Text>
      )}
    </View>
  );
}
/** Something that comes up from behind the planet. */
function Rise({from, ms = 1100, style, children, ...coming}: Coming & {from: number; ms?: number; style: ViewStyle; children: React.ReactNode}) {
  const v = useCome(coming, ms);
  return <Animated.View style={[style, {transform: [{translateY: v.interpolate({inputRange: [0, 1], outputRange: [from, 0]})}]}]}>{children}</Animated.View>;
}

// ---------- words ----------
type Say = {look: Look; children: string};
// (a phone is narrow: one long word is reason enough for the smaller size)
const isLong = (words: string, narrow: boolean) => words.split('\n').some(l => l.length > 28) || (narrow && words.split(/\s/).some(w => w.length > 14));
const Title = ({look, children}: Say) => (
  <Text style={[styles.title, look.text.title, isLong(children, !!look.grow) && look.text.long]} numberOfLines={3} textBreakStrategy={look.grow ? 'balanced' : undefined} maxFontSizeMultiplier={look.grow}>
    {children}
  </Text>
);
const Line = ({look, children}: Say) => (
  <Text style={[styles.line, look.text.line]} numberOfLines={3} textBreakStrategy={look.grow ? 'balanced' : undefined} maxFontSizeMultiplier={look.grow}>
    {children}
  </Text>
);

type Props = {page: Page; beat: number; calm: boolean; story: Story; look: Look; /** the last page's own foot */ end?: React.ReactNode};

/** The posters that rise from behind the planet and stand on it: the pages 'top' and 'podium'. */
export function Standing({page, beat, calm, story: s, look}: Props) {
  const {width, height, crest, fall, text, stand} = look;
  const {x: middle, off, col} = stand;
  const v = fall / 56;
  if (page.id === 'top') {
    const w = stand.top;
    return (
      <Rise on calm={calm} delay={150} ms={1500} from={w * 1.6} style={{position: 'absolute', left: middle - w / 2, top: crest + Math.max(8 * v, fall * (w / width) ** 2 + 5) - w * 1.5}}>
        <Poster t={s.top[0]} width={w} />
      </Rise>
    );
  }
  const step = (t: Place, x: number, w: number, at: number) => (
    <Rise key={t.rank} on={beat >= at} calm={calm} from={w * 1.5 + 80 * v} style={{position: 'absolute', left: x - col / 2, width: col, bottom: height - edgeAt(look, x + (x > middle ? w / 2 : -w / 2)) - 8 * v, alignItems: 'center'}}>
      <Text style={[styles.stepName, look.grow ? text.about : null, styles.bold]} numberOfLines={2} maxFontSizeMultiplier={look.grow}>
        {t.name}
      </Text>
      <Text style={[styles.stepHours, look.grow ? text.label : null]} maxFontSizeMultiplier={look.grow}>{t.hours}</Text>
      <Poster t={t} width={w} />
    </Rise>
  );
  const [first, second, third] = s.top;
  return (
    <>
      {step(third, middle + off, stand.side, 1)}
      {step(second, middle - off, stand.side, 2)}
      {step(first, middle, stand.first, 3)}
    </>
  );
}

const TILT = [-9, 7, -4, 11, -6, 5, -11, 8, -3, 6];
function Stamp({i, size, ...coming}: Coming & {i: number; size: number}) {
  const v = useCome({...coming, delay: i * STAMP.step}, 380, SPRING);
  return (
    <Animated.View style={[styles.stamp, {opacity: v.interpolate({inputRange: [0, 0.4, 1], outputRange: [0, 1, 1]}), transform: [{rotate: `${TILT[i]}deg`}, {scale: v.interpolate({inputRange: [0, 1], outputRange: [2.2, 1]})}]}]}>
      <Star size={size} color={colors.star} />
    </Animated.View>
  );
}

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export default function YearPage({page: p, beat, calm, story: s, look, end}: Props) {
  const {width, text, gap, room, beside, grow} = look;
  const lines = p.lines;
  // a line of words, at its beat
  const say = (i: number, at: number, above: number = gap[1]) =>
    lines[i] ? (
      <Come on={beat >= at} calm={calm} style={{marginTop: above}}>
        <Line look={look}>{lines[i]}</Line>
      </Come>
    ) : null;
  const small = p.small ? (
    <Text style={[styles.small, text.small]} maxFontSizeMultiplier={grow}>
      {p.small}
    </Text>
  ) : null;
  const title = (at = 0) => (
    <Come on={beat >= at} calm={calm || !at}>
      <Title look={look}>{p.title!}</Title>
    </Come>
  );
  const unit = (said: string) => (
    <Come on={beat >= 1} calm={calm}>
      <Text style={[styles.unit, text.unit]} maxFontSizeMultiplier={grow}>
        {said}
      </Text>
    </Come>
  );
  const big = (value: string, ms: number, says: string) => (
    <Odometer text={value} size={value.length > 4 && grow ? look.huge * 0.67 : look.huge} ms={ms} delay={200} calm={calm} accessibilityLabel={says} />
  );
  // words above a picture and under it; beside each other where there is no height for that
  const around = (above: React.ReactNode, picture: React.ReactNode, under?: React.ReactNode, first?: boolean) =>
    beside ? (
      <View style={styles.pair}>
        {first ? <View style={styles.part}>{picture}</View> : null}
        <View style={styles.part}>
          {above}
          {under}
        </View>
        {first ? null : <View style={styles.part}>{picture}</View>}
      </View>
    ) : (
      <>
        {above}
        {picture}
        {under}
      </>
    );
  const across = Math.min(460, beside ? room / 2 - 20 : room);

  const sign = useMemo(() => {
    const xs = s.type.stars.map(d => d[0]);
    const ys = s.type.stars.map(d => d[1]);
    const [x0, y0] = [Math.min(...xs) - 4, Math.min(...ys) - 4];
    const [w, h] = [Math.max(...xs) + 4 - x0, Math.max(...ys) + 4 - y0];
    const z = Math.min(look.sign.height / h, look.sign.width / w, 3.4);
    return {width: w * z, height: h * z, dots: s.type.stars.map(([x, y], i) => ({x: (x - x0) * z, y: (y - y0) * z, size: i ? 5 : 7}))};
  }, [s, look]);

  const body = () => {
    switch (p.id) {
      case 'hours':
        return (
          <>
            {big(s.hours.value, 1400, s.hours.value)}
            {unit(s.hours.unit)}
            {say(0, 2)}
            {say(1, 3, gap[2])}
          </>
        );
      case 'rank': {
        const {rungs, mine} = s.climb!;
        const {height, width: thick, gap: apart} = look.climb;
        return around(
          small,
          <View style={[styles.climb, {height, gap: apart, marginBottom: beside ? 0 : gap[0]}]}>
            {Array.from({length: rungs}, (_, i) => {
              const me = rungs - 1 - i === mine;
              return <Column key={i} on calm={calm} delay={300 + i * 110} width={thick} height={Math.round(height * (0.16 + 0.84 * ((i + 1) / rungs) ** 1.4))} style={me ? styles.mine : styles.other} />;
            })}
          </View>,
          <>
            {title(1)}
            {say(0, 2)}
            {say(1, 3, gap[2])}
          </>,
          true,
        );
      }
      case 'top':
        return (
          <>
            {small}
            {title(1)}
            {say(0, 2, gap[2])}
          </>
        );
      case 'podium':
        return (
          <>
            {title()}
            {say(0, 4, grow ? gap[2] : spacing.xs)}
          </>
        );
      case 'genres':
        return around(
          <>
            {title()}
            {grow ? <View style={{height: gap[2]}} /> : null}
            <Line look={look}>{lines[0]}</Line>
          </>,
          <View style={[styles.genres, {width: across, marginTop: beside ? 0 : gap[0]}]}>
            {s.genres.map((g, i) => (
              <Genre key={g.name} g={g} look={look} on={beat >= 1} calm={calm} delay={i * 140} width={across} />
            ))}
          </View>,
        );
      case 'night': {
        const {height, width: thick, gap: apart} = look.week;
        return around(
          <>
            {small}
            {title()}
          </>,
          <View style={[styles.week, {height: height + 26, gap: apart, marginTop: beside ? 0 : gap[0]}]}>
            {s.week.values.map((v, i) => (
              <View key={i} style={styles.day}>
                <Column on={beat >= 1} calm={calm} delay={i * 80} width={thick} height={Math.max(4, Math.round(v * height))} style={i === s.week.top ? styles.white : styles.dayBar} />
                <Text style={[styles.dim, text.label, i === s.week.top && styles.dayTop]} allowFontScaling={false}>
                  {DAY_LETTERS[i]}
                </Text>
              </View>
            ))}
          </View>,
          say(0, 2),
        );
      }
      case 'streak':
        return around(
          <>
            {title()}
            {grow ? <View style={{height: gap[2]}} /> : null}
            <Line look={look}>{lines[0]}</Line>
          </>,
          <View style={{marginTop: beside ? 0 : gap[1]}}>
            <Nights s={s} on={beat >= 1} calm={calm} width={look.nights.width} height={look.nights.height} />
          </View>,
        );
      case 'longest': {
        const h = s.longest!.hours;
        const n = Math.max(1, Math.ceil(h));
        return (
          <>
            {small}
            {big(s.longest!.clock, 1200, `${s.longest!.clock} hours`)}
            {unit('hours without getting up')}
            {say(0, 2, grow ? gap[2] : spacing.xs)}
            <View style={[styles.sitting, {marginTop: gap[1]}]}>
              {Array.from({length: n}, (_, i) => (
                <Fill key={i} white on={beat >= 2} calm={calm} delay={i * 320} ms={320} to={h - i} width={(Math.min(440, room) - 7 * (n - 1)) / n} height={10} />
              ))}
            </View>
            {say(1, 3)}
          </>
        );
      }
      case 'stamps': {
        const c = s.stamps!;
        const {slot} = look;
        const faint = [styles.faint, text.label];
        return around(
          small,
          <View style={[styles.card, {width: slot * 5 + 100, marginBottom: beside ? 0 : gap[1]}]} accessible accessibilityLabel={`A card with ${c.shown} of 10 stars`}>
            <View style={styles.cardRow}>
              <Text style={styles.cardName}>Aurora</Text>
              <Text style={faint}>{c.card}</Text>
            </View>
            <View style={styles.slots}>
              {Array.from({length: 10}, (_, i) => (
                <View key={i} style={[styles.slot, {width: slot, height: slot, borderRadius: slot / 2}]}>
                  <Text style={faint} allowFontScaling={false}>
                    {i === 9 ? c.free : i + 1}
                  </Text>
                  {i < c.shown ? <Stamp i={i} size={slot - 6} on={beat >= 1} calm={calm} /> : null}
                </View>
              ))}
            </View>
            <Text style={faint}>{c.foot}</Text>
          </View>,
          <>
            {title(2)}
            {say(0, 3, gap[2])}
          </>,
          true,
        );
      }
      case 'awards':
        return (
          <>
            {title()}
            <View style={[styles.awards, {width: Math.min(room, beside ? room : 640), marginTop: gap[0]}, beside && styles.two]}>
              {s.awards.map((a, i) => (
                <Come key={a.id} on={beat >= i + 1} calm={calm} style={beside ? {width: room / 2 - 14} : null}>
                  <AwardLine a={a} look={look} />
                </Come>
              ))}
            </View>
          </>
        );
      case 'type':
        return around(
          small,
          <Sign on={beat >= 1} calm={calm} dots={sign.dots} lines={s.type.lines} step={190} width={sign.width} height={sign.height} />,
          <View style={[styles.under, {marginTop: beside ? 0 : gap[0]}]}>
            {title(2)}
            {say(0, 3, gap[2])}
          </View>,
          true,
        );
      case 'roasts':
        return (
          <>
            {title()}
            <View style={{width: Math.min(740, room), marginTop: gap[0], gap: grow ? gap[1] : 13}}>
              {lines.map((l, i) => (
                <Come key={i} on={beat >= i + 1} calm={calm}>
                  <Text style={[styles.saying, text.saying]} numberOfLines={beside ? 2 : 4} textBreakStrategy={grow ? 'balanced' : undefined} maxFontSizeMultiplier={grow}>
                    {l}
                  </Text>
                </Come>
              ))}
            </View>
          </>
        );
      case 'finale':
        return (
          end || (
            <>
              {title()}
              {say(0, 0, gap[2])}
              <View style={styles.numbers}>
                {s.numbers.map(n => (
                  <View key={n.label} style={styles.number}>
                    <Text style={[text.title, styles.value]}>{n.value}</Text>
                    <Text style={styles.label}>{n.label}</Text>
                  </View>
                ))}
              </View>
            </>
          )
        );
      default:
        return (
          <>
            {title()}
            {say(0, 1, gap[0])}
            {say(1, 2, gap[2])}
          </>
        );
    }
  };

  return (
    <>
      <View style={[styles.page, boxOf(look, p.id)]} testID={`wrapped.page.${p.id}`}>
        {body()}
      </View>
      {p.id === 'night'
        ? ['6 pm', 'midnight', '6 am'].map((hour, i) => (
            <Come key={hour} on={beat >= 1} calm={calm} delay={400} style={[styles.hour, {left: (width * (i + 1)) / 4 - 45, top: edgeAt(look, (width * (i + 1)) / 4) - (grow ? 27 : (28 * width) / 960)}]}>
              <Text style={[styles.dim, text.label, styles.hourName]} maxFontSizeMultiplier={grow}>
                {hour}
              </Text>
            </Come>
          ))
        : null}
    </>
  );
}

/** A genre and as much of its line as it was watched. */
export function Genre({g, look, width, ...coming}: Coming & {g: Story['genres'][number]; look: Look; width: number}) {
  const words = [styles.genreName, look.grow ? look.text.name : null];
  return (
    <View style={styles.genre}>
      <View style={styles.genreWords}>
        <Text style={[words, styles.semi]}>{g.name}</Text>
        <Text style={[words, styles.semi, styles.dim]}>{g.pct}</Text>
      </View>
      <Fill {...coming} to={g.fill} width={width} height={5} />
    </View>
  );
}

export function AwardLine({a, look}: {a: Award; look: Look}) {
  return (
    <View style={styles.award}>
      <Svg width={30} height={30} viewBox="0 0 24 24" fill="none" stroke={colors.star} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <Path d={ICONS[a.icon] || ICONS.flag} />
      </Svg>
      <View style={styles.awardWords}>
        <Text style={[styles.awardName, look.text.name]} maxFontSizeMultiplier={look.grow}>
          {a.title}
        </Text>
        <Text style={[styles.dim, look.text.about]} numberOfLines={look.grow ? 4 : 2} maxFontSizeMultiplier={look.grow}>
          {a.line}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {position: 'absolute', alignItems: 'center', justifyContent: 'center'},
  pair: {flexDirection: 'row', alignItems: 'center', gap: 30},
  part: {flex: 1, alignItems: 'center'},
  dim: {color: colors.textDim},
  faint: {color: colors.textFaint},
  under: {alignItems: 'center'},
  semi: {fontWeight: '600'},
  bold: {fontWeight: '700'},
  title: {color: colors.text, textAlign: 'center'},
  small: {color: colors.textDim, marginBottom: 10},
  line: {color: colors.textDim, textAlign: 'center', maxWidth: 640},
  unit: {color: colors.text, textAlign: 'center'},

  track: {overflow: 'hidden', backgroundColor: QUIET},
  cut: {overflow: 'hidden'},
  white: {backgroundColor: colors.white},
  colours: {experimental_backgroundImage: `linear-gradient(90deg, ${track.colors.map((c, i) => `${c} ${track.stops[i] * 100}%`).join(', ')})`},

  climb: {flexDirection: 'row', alignItems: 'flex-end'},
  other: {backgroundColor: QUIET},
  mine: {experimental_backgroundImage: `linear-gradient(180deg, ${colors.white}, ${colors.progress})`},

  poster: {borderRadius: radius.m, overflow: 'hidden', backgroundColor: colors.picture, justifyContent: 'center'},
  letter: {color: colors.textFaint, fontSize: 60, fontWeight: '700', textAlign: 'center'},
  stepName: {color: colors.text, fontSize: 17, lineHeight: 22, textAlign: 'center'},
  stepHours: {color: colors.textDim, fontSize: 15, lineHeight: 20, marginBottom: 10},

  genres: {gap: 13},
  genre: {gap: 7},
  genreWords: {flexDirection: 'row', justifyContent: 'space-between'},
  genreName: {color: colors.text, fontSize: 17, lineHeight: 22},

  week: {flexDirection: 'row', alignItems: 'flex-end'},
  day: {alignItems: 'center', gap: 5},
  dayBar: {backgroundColor: 'rgba(226,222,255,0.28)'},
  dayTop: {color: colors.white},
  hour: {position: 'absolute', width: 90, alignItems: 'center'},
  hourName: {fontWeight: '400'},

  far: {position: 'absolute', borderRadius: 4, backgroundColor: STARLIGHT, opacity: 0.34},
  join: {position: 'absolute', height: 1.5, backgroundColor: 'rgba(214,230,255,0.6)'},
  dot: {position: 'absolute', alignItems: 'center', justifyContent: 'center'},
  halo: {position: 'absolute', opacity: 0.45, tintColor: STARLIGHT},

  sitting: {flexDirection: 'row', gap: 7},

  card: {paddingHorizontal: 22, paddingVertical: 14, borderRadius: radius.l, backgroundColor: colors.surface},
  cardRow: {flexDirection: 'row', justifyContent: 'space-between'},
  cardName: {color: colors.text, fontSize: 16, lineHeight: 21, fontWeight: '700'},
  slots: {flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginVertical: 10},
  slot: {borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(226,222,255,0.3)', alignItems: 'center', justifyContent: 'center'},
  stamp: {position: 'absolute'},

  awards: {gap: 13},
  two: {flexDirection: 'row', flexWrap: 'wrap', columnGap: 28},
  award: {flexDirection: 'row', gap: 16},
  awardWords: {flex: 1},
  awardName: {color: colors.text},

  saying: {color: colors.text, textAlign: 'center'},

  numbers: {flexDirection: 'row', gap: 54, marginTop: 30},
  number: {alignItems: 'center'},
  value: {color: colors.text, letterSpacing: -1.4},
  label: {color: colors.textDim, fontSize: 17, lineHeight: 23},
});
