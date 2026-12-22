// The pages of Wrapped. A page is laid out whole from the start and each piece comes in at its beat, so
// nothing on it ever jumps; calm hands it the last beat at once. The screen keeps the clock (screens/Wrapped.tsx).
import React, {useEffect, useMemo} from 'react';
import {Animated, Image, StyleProp, StyleSheet, Text, View, ViewStyle} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {artPath, artPx, imgSrc} from '../../api';
import theme from '../../theme';
import {EASE, LINEAR, SPRING, tween, useValue} from '../anim';
import {lineBox} from '../constellation';
import Odometer from '../Odometer';
import {GLOW_SRC, Star} from '../Star';
import {STARLIGHT, stageOf} from './Stage';
import {Page, Place, STAMP, Story} from './story';

const {colors, fontSize, radius, spacing, track} = theme;
// the show speaks louder than a page of the app
const LOUD = fontSize.hero * 1.2;
const HUGE = 150;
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

function Poster({t, width}: {t: Place; width: number}) {
  const src = t.poster ? imgSrc(artPath(t.poster, artPx(width)) || t.poster) : null;
  return (
    <View style={[styles.poster, {width, height: width * 1.5}]}>
      <Text style={styles.posterName} numberOfLines={4}>
        {t.name}
      </Text>
      {src ? <Image source={src} fadeDuration={0} style={StyleSheet.absoluteFill} /> : null}
    </View>
  );
}
/** Something that comes up from behind the planet. */
function Rise({from, ms = 1100, style, children, ...coming}: Coming & {from: number; ms?: number; style: ViewStyle; children: React.ReactNode}) {
  const v = useCome(coming, ms);
  return <Animated.View style={[style, {transform: [{translateY: v.interpolate({inputRange: [0, 1], outputRange: [from, 0]})}]}]}>{children}</Animated.View>;
}

// ---------- words ----------
const Title = ({children}: {children: string}) => (
  <Text style={[styles.title, children.split('\n').some(l => l.length > 28) && styles.titleLong]} numberOfLines={3}>
    {children}
  </Text>
);
const Line = ({children}: {children: string}) => (
  <Text style={styles.line} numberOfLines={3}>
    {children}
  </Text>
);

type Props = {page: Page; beat: number; calm: boolean; story: Story; width: number; height: number};

/** The posters that rise from behind the planet and stand on it: the pages 'top' and 'podium'. */
export function Standing({page, beat, calm, story: s, width, height}: Props) {
  const {k, crest, edgeAt} = stageOf(width, height);
  if (page.id === 'top') {
    const w = 152 * k;
    return (
      <Rise on calm={calm} delay={150} ms={1500} from={w * 1.6} style={{position: 'absolute', left: (width - w) / 2, top: crest + 8 * k - w * 1.5}}>
        <Poster t={s.top[0]} width={w} />
      </Rise>
    );
  }
  const col = 190 * k;
  const step = (t: Place, x: number, w: number, at: number) => (
    <Rise key={t.rank} on={beat >= at} calm={calm} from={w * 1.5 + 80 * k} style={{position: 'absolute', left: x - col / 2, width: col, bottom: height - edgeAt(x + (x > width / 2 ? w / 2 : -w / 2)) - 8 * k, alignItems: 'center'}}>
      <Text style={styles.stepName} numberOfLines={2}>
        {t.name}
      </Text>
      <Text style={styles.stepHours}>{t.hours}</Text>
      <Poster t={t} width={w} />
    </Rise>
  );
  const [first, second, third] = s.top;
  return (
    <>
      {step(third, width / 2 + 200 * k, 112 * k, 1)}
      {step(second, width / 2 - 200 * k, 112 * k, 2)}
      {step(first, width / 2, 140 * k, 3)}
    </>
  );
}

const SLOT = 52;
const TILT = [-9, 7, -4, 11, -6, 5, -11, 8, -3, 6];
function Stamp({i, ...coming}: Coming & {i: number}) {
  const v = useCome({...coming, delay: i * STAMP.step}, 380, SPRING);
  return (
    <Animated.View style={[styles.stamp, {opacity: v.interpolate({inputRange: [0, 0.4, 1], outputRange: [0, 1, 1]}), transform: [{rotate: `${TILT[i]}deg`}, {scale: v.interpolate({inputRange: [0, 1], outputRange: [2.2, 1]})}]}]}>
      <Star size={46} color={colors.star} />
    </Animated.View>
  );
}

const DAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export default function YearPage({page: p, beat, calm, story: s, width, height}: Props) {
  const {k, crest, edgeAt} = stageOf(width, height);
  const lines = p.lines;
  const small = p.small ? <Text style={styles.small}>{p.small}</Text> : null;
  // a line of words, at its beat
  const say = (i: number, at: number, gap: number = spacing.md) =>
    lines[i] ? (
      <Come on={beat >= at} calm={calm} style={{marginTop: gap}}>
        <Line>{lines[i]}</Line>
      </Come>
    ) : null;

  const sign = useMemo(() => {
    const xs = s.type.stars.map(d => d[0]);
    const ys = s.type.stars.map(d => d[1]);
    const [x0, y0] = [Math.min(...xs) - 4, Math.min(...ys) - 4];
    const [w, h] = [Math.max(...xs) + 4 - x0, Math.max(...ys) + 4 - y0];
    const z = Math.min(130 / h, 460 / w, 3.4);
    return {width: w * z, height: h * z, dots: s.type.stars.map(([x, y], i) => ({x: (x - x0) * z, y: (y - y0) * z, size: i ? 5 : 7}))};
  }, [s]);

  const body = () => {
    switch (p.id) {
      case 'hours':
        return (
          <>
            <Odometer text={s.hours.value} size={HUGE} weight="700" color={colors.text} ms={1400} delay={200} calm={calm} accessibilityLabel={s.hours.value} />
            <Come on={beat >= 1} calm={calm}>
              <Text style={styles.unit}>{s.hours.unit}</Text>
            </Come>
            {say(0, 2)}
            {say(1, 3, spacing.sm)}
          </>
        );
      case 'rank': {
        const {rungs, mine} = s.climb!;
        return (
          <>
            {small}
            <View style={styles.climb}>
              {Array.from({length: rungs}, (_, i) => {
                const me = rungs - 1 - i === mine;
                return <Column key={i} on calm={calm} delay={300 + i * 110} width={36} height={Math.round(130 * (0.16 + 0.84 * ((i + 1) / rungs) ** 1.4))} style={me ? styles.mine : styles.other} />;
              })}
            </View>
            <Come on={beat >= 1} calm={calm}>
              <Title>{p.title!}</Title>
            </Come>
            {say(0, 2)}
            {say(1, 3, spacing.sm)}
          </>
        );
      }
      case 'top':
        return (
          <>
            {small}
            <Come on={beat >= 1} calm={calm}>
              <Title>{p.title!}</Title>
            </Come>
            {say(0, 2, spacing.sm)}
          </>
        );
      case 'podium':
        return (
          <>
            <Title>{p.title!}</Title>
            {say(0, 4, spacing.xs)}
          </>
        );
      case 'genres':
        return (
          <>
            <Title>{p.title!}</Title>
            <Line>{lines[0]}</Line>
            <View style={styles.genres}>
              {s.genres.map((g, i) => (
                <View key={g.name} style={styles.genre}>
                  <View style={styles.genreWords}>
                    <Text style={styles.genreName}>{g.name}</Text>
                    <Text style={styles.genrePct}>{g.pct}</Text>
                  </View>
                  <Fill on={beat >= 1} calm={calm} delay={i * 140} to={g.fill} width={460} height={5} />
                </View>
              ))}
            </View>
          </>
        );
      case 'night':
        return (
          <>
            {small}
            <Title>{p.title!}</Title>
            <View style={styles.week}>
              {s.week.values.map((v, i) => (
                <View key={i} style={styles.day}>
                  <Column on={beat >= 1} calm={calm} delay={i * 80} width={22} height={Math.max(4, Math.round(v * 84))} style={i === s.week.top ? styles.white : styles.dayBar} />
                  <Text style={[styles.dayName, i === s.week.top && styles.dayTop]}>{DAY_LETTERS[i]}</Text>
                </View>
              ))}
            </View>
            {say(0, 2)}
          </>
        );
      case 'streak':
        return (
          <>
            <Title>{p.title!}</Title>
            <Line>{lines[0]}</Line>
            <View style={styles.nights}>
              <Nights s={s} on={beat >= 1} calm={calm} width={width - spacing.pageX * 2} height={220 * k} />
            </View>
          </>
        );
      case 'longest': {
        const h = s.longest!.hours;
        const n = Math.max(1, Math.ceil(h));
        return (
          <>
            {small}
            <Odometer text={s.longest!.clock} size={HUGE} weight="700" color={colors.text} ms={1200} delay={200} calm={calm} accessibilityLabel={`${s.longest!.clock} hours`} />
            <Come on={beat >= 1} calm={calm}>
              <Text style={styles.unit}>hours without getting up</Text>
            </Come>
            {say(0, 2, spacing.xs)}
            <View style={styles.sitting}>
              {Array.from({length: n}, (_, i) => (
                <Fill key={i} white on={beat >= 2} calm={calm} delay={i * 320} ms={320} to={h - i} width={(440 - 7 * (n - 1)) / n} height={10} />
              ))}
            </View>
            {say(1, 3)}
          </>
        );
      }
      case 'stamps': {
        const c = s.stamps!;
        return (
          <>
            {small}
            <View style={styles.card} accessible accessibilityLabel={`A card with ${c.shown} of 10 stars`}>
              <View style={styles.cardRow}>
                <Text style={styles.cardName}>Aurora</Text>
                <Text style={styles.cardSmall}>{c.card}</Text>
              </View>
              <View style={styles.slots}>
                {Array.from({length: 10}, (_, i) => (
                  <View key={i} style={styles.slot}>
                    <Text style={styles.cardSmall}>{i === 9 ? c.free : i + 1}</Text>
                    {i < c.shown ? <Stamp i={i} on={beat >= 1} calm={calm} /> : null}
                  </View>
                ))}
              </View>
              <Text style={styles.cardSmall}>{c.foot}</Text>
            </View>
            <Come on={beat >= 2} calm={calm}>
              <Title>{p.title!}</Title>
            </Come>
            {say(0, 3, spacing.sm)}
          </>
        );
      }
      case 'awards':
        return (
          <>
            <Title>{p.title!}</Title>
            <View style={styles.awards}>
              {s.awards.map((a, i) => (
                <Come key={a.id} on={beat >= i + 1} calm={calm} style={styles.award}>
                  <Svg width={30} height={30} viewBox="0 0 24 24" fill="none" stroke={colors.star} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                    <Path d={ICONS[a.icon] || ICONS.flag} />
                  </Svg>
                  <View style={styles.awardWords}>
                    <Text style={styles.awardName}>{a.title}</Text>
                    <Text style={styles.awardLine} numberOfLines={2}>
                      {a.line}
                    </Text>
                  </View>
                </Come>
              ))}
            </View>
          </>
        );
      case 'type':
        return (
          <>
            {small}
            <Sign on={beat >= 1} calm={calm} dots={sign.dots} lines={s.type.lines} step={190} width={sign.width} height={sign.height} />
            <Come on={beat >= 2} calm={calm} style={styles.under}>
              <Title>{p.title!}</Title>
            </Come>
            {say(0, 3, spacing.sm)}
          </>
        );
      case 'roasts':
        return (
          <>
            <Title>{p.title!}</Title>
            <View style={styles.said}>
              {lines.map((l, i) => (
                <Come key={i} on={beat >= i + 1} calm={calm}>
                  <Text style={styles.saying} numberOfLines={3}>
                    {l}
                  </Text>
                </Come>
              ))}
            </View>
          </>
        );
      case 'finale':
        return (
          <>
            <Title>{p.title!}</Title>
            {say(0, 0, spacing.sm)}
            <View style={styles.numbers}>
              {s.numbers.map(n => (
                <View key={n.label} style={styles.number}>
                  <Text style={styles.value}>{n.value}</Text>
                  <Text style={styles.label}>{n.label}</Text>
                </View>
              ))}
            </View>
          </>
        );
      default:
        return (
          <>
            <Title>{p.title!}</Title>
            {say(0, 1, spacing.lg)}
            {say(1, 2, spacing.sm)}
          </>
        );
    }
  };

  // the posters stand on the planet: the words keep to the sky above them
  const foot = p.id === 'top' ? crest - 232 * k : p.id === 'podium' ? 136 * k : crest - 12 * k;
  return (
    <>
      <View style={[styles.page, {height: foot - spacing.pageY}]} testID={`wrapped.page.${p.id}`}>
        {body()}
      </View>
      {p.id === 'night'
        ? ['6 pm', 'midnight', '6 am'].map((hour, i) => (
            <Come key={hour} on={beat >= 1} calm={calm} delay={400} style={[styles.hour, {left: (width * (i + 1)) / 4 - 45, top: edgeAt((width * (i + 1)) / 4) - 28 * k}]}>
              <Text style={styles.hourName}>{hour}</Text>
            </Come>
          ))
        : null}
    </>
  );
}

const styles = StyleSheet.create({
  page: {position: 'absolute', left: spacing.pageX, right: spacing.pageX, top: spacing.pageY, alignItems: 'center', justifyContent: 'center'},
  title: {color: colors.text, fontSize: LOUD, lineHeight: 53, fontWeight: '700', letterSpacing: -1.6, textAlign: 'center'},
  titleLong: {fontSize: 34, lineHeight: 39, letterSpacing: -0.9},
  small: {color: colors.textDim, fontSize: 17, lineHeight: 23, fontWeight: '600', marginBottom: 10},
  line: {color: colors.textDim, fontSize: fontSize.row, lineHeight: 28, textAlign: 'center', maxWidth: 640},
  unit: {color: colors.text, fontSize: 30, lineHeight: 37, fontWeight: '700', letterSpacing: -0.7, textAlign: 'center'},
  under: {marginTop: spacing.lg},

  track: {overflow: 'hidden', backgroundColor: QUIET},
  cut: {overflow: 'hidden'},
  white: {backgroundColor: colors.white},
  colours: {experimental_backgroundImage: `linear-gradient(90deg, ${track.colors.map((c, i) => `${c} ${track.stops[i] * 100}%`).join(', ')})`},

  climb: {flexDirection: 'row', alignItems: 'flex-end', gap: 10, height: 130, marginBottom: spacing.lg},
  other: {backgroundColor: QUIET},
  mine: {experimental_backgroundImage: `linear-gradient(180deg, ${colors.white}, ${colors.progress})`},

  poster: {borderRadius: radius.m, overflow: 'hidden', backgroundColor: colors.picture, justifyContent: 'center'},
  posterName: {color: colors.textDim, fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center', paddingHorizontal: 12},
  stepName: {color: colors.text, fontSize: 17, lineHeight: 22, fontWeight: '700', textAlign: 'center'},
  stepHours: {color: colors.textDim, fontSize: 15, lineHeight: 20, marginBottom: 10},

  genres: {width: 460, marginTop: spacing.lg, gap: 13},
  genre: {gap: 7},
  genreWords: {flexDirection: 'row', justifyContent: 'space-between'},
  genreName: {color: colors.text, fontSize: 17, lineHeight: 22, fontWeight: '600'},
  genrePct: {color: colors.textDim, fontSize: 17, lineHeight: 22, fontWeight: '600'},

  week: {flexDirection: 'row', alignItems: 'flex-end', gap: 12, height: 110, marginTop: spacing.lg},
  day: {alignItems: 'center', gap: 5},
  dayBar: {backgroundColor: 'rgba(226,222,255,0.28)'},
  dayName: {color: colors.textDim, fontSize: fontSize.small, lineHeight: 19, fontWeight: '600'},
  dayTop: {color: colors.white},
  hour: {position: 'absolute', width: 90, alignItems: 'center'},
  hourName: {color: colors.textDim, fontSize: fontSize.small, lineHeight: 19},

  nights: {marginTop: spacing.md},
  far: {position: 'absolute', borderRadius: 4, backgroundColor: STARLIGHT, opacity: 0.34},
  join: {position: 'absolute', height: 1.5, backgroundColor: 'rgba(214,230,255,0.6)'},
  dot: {position: 'absolute', alignItems: 'center', justifyContent: 'center'},
  halo: {position: 'absolute', opacity: 0.45, tintColor: STARLIGHT},

  sitting: {flexDirection: 'row', gap: 7, marginTop: spacing.md},

  card: {width: 360, paddingHorizontal: 22, paddingVertical: 14, borderRadius: radius.l, backgroundColor: colors.surface, marginBottom: spacing.md},
  cardRow: {flexDirection: 'row', justifyContent: 'space-between'},
  cardName: {color: colors.text, fontSize: 16, lineHeight: 21, fontWeight: '700'},
  cardSmall: {color: colors.textFaint, fontSize: fontSize.small, lineHeight: 19, fontWeight: '600'},
  slots: {flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginVertical: 10},
  slot: {width: SLOT, height: SLOT, borderRadius: SLOT / 2, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(226,222,255,0.3)', alignItems: 'center', justifyContent: 'center'},
  stamp: {position: 'absolute'},

  awards: {width: 640, marginTop: spacing.lg, gap: 13},
  award: {flexDirection: 'row', gap: 16},
  awardWords: {flex: 1},
  awardName: {color: colors.text, fontSize: 19, lineHeight: 25, fontWeight: '700'},
  awardLine: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22},

  said: {width: 740, marginTop: spacing.lg, gap: 13},
  saying: {color: colors.text, fontSize: fontSize.row, lineHeight: 27, fontWeight: '600', textAlign: 'center'},

  numbers: {flexDirection: 'row', gap: 54, marginTop: 30},
  number: {alignItems: 'center'},
  value: {color: colors.text, fontSize: LOUD, lineHeight: 55, fontWeight: '700', letterSpacing: -1.4},
  label: {color: colors.textDim, fontSize: 17, lineHeight: 23},
});
