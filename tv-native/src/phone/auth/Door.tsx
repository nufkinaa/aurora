// The door: what stands before anybody is in, on one night with the planet's edge. One question at a time;
// Back stands at the top only when there is a way back, and a quiet line lies on the planet. The website's
// (js/door.js, css/n/door.css).
import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import {ActivityIndicator, Animated, BackHandler, Image, Keyboard, KeyboardAvoidingView, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View, useWindowDimensions} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Svg, {Defs, LinearGradient, Path, Stop} from 'react-native-svg';
import {PASSWORD_HELP, passwordStrength} from '../../passRules';
import Btn, {IconBtn} from '../ui/Btn';
import Face from '../ui/Face';
import Field from '../ui/Field';
import Icon from '../ui/Icon';
import Tap from '../ui/Tap';
import {colors, EASE, FIXED, motion, radius, size, space, track, type} from '../theme';

const MARK = require('../assets/icon.png');

/** Android's Back on a page of the door. undefined: this page is the floor, and Back leaves the app.
 *  null: it does nothing here. */
export function useBack(back?: (() => void) | null) {
  const now = useRef(back);
  now.current = back;
  const held = back !== undefined;
  useEffect(() => {
    if (!held) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      now.current?.();
      return true;
    });
    return () => sub.remove();
  }, [held]);
}

/** How much is free above the keyboard: a small face when it is `short`, only the question when `tiny`. */
const Room = createContext({short: false, tiny: false});
export const useRoom = () => useContext(Room);

/** The keyboard's height, 0 while it is away. */
export const useKeys = () => {
  const [keys, setKeys] = useState(() => Keyboard.metrics()?.height || 0);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', e => setKeys(e.endCoordinates?.height || 0));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeys(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return keys;
};

type Act = {label: string; onPress: () => void; uiId?: string};
type DoorProps = {
  back?: (() => void) | null;
  /** the quiet line on the planet */
  foot?: Act | null;
  /** a full house: less sky above the faces */
  lots?: boolean;
  scroller?: React.Ref<ScrollView>;
  children?: React.ReactNode;
};

export function Door({back, foot, lots, scroller, children}: DoorProps) {
  const {width, height} = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keys = useKeys();
  useBack(back);
  const free = height - insets.top - (keys || insets.bottom);
  const short = free < 480;
  const tiny = free < 300;
  const flat = height < 480;
  const ground = (flat ? 48 : 62) + insets.bottom;
  const bend = flat ? 16 : 26;
  const sky = short ? 0 : (height - insets.top) * (lots ? 0.1 : 0.15);
  return (
    <Room.Provider value={{short, tiny}}>
      <KeyboardAvoidingView behavior="height" style={s.fill}>
        <ScrollView
          ref={scroller}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          overScrollMode="never"
          contentContainerStyle={{paddingTop: insets.top, paddingBottom: keys ? 12 : ground + bend + 30, paddingHorizontal: space.page, alignItems: 'center'}}>
          {tiny && !back ? null : (
            <View style={s.bar}>
              {back ? <IconBtn icon="back" says="Back" uiId="door.back" color={colors.text} onPress={back} style={s.back} /> : null}
              {tiny ? null : (
                <View style={s.brand} accessible accessibilityLabel="Aurora">
                  <Image source={MARK} style={s.mark} fadeDuration={0} />
                  <Text style={s.name} allowFontScaling={false}>
                    Aurora
                  </Text>
                </View>
              )}
            </View>
          )}
          <View style={{height: Math.max(tiny ? 0 : 8, sky - size.bar)}} />
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
      <View style={[s.planet, {height: ground + bend}]} pointerEvents="box-none">
        <Planet width={width} ground={ground} bend={bend} />
        {foot && !keys ? (
          <View style={[s.foot, {bottom: insets.bottom, height: ground - insets.bottom}]} pointerEvents="box-none">
            <Btn quiet small {...foot} />
          </View>
        ) : null}
      </View>
    </Room.Provider>
  );
}

const AIR = 40;
const Planet = React.memo(function Planet({width, ground, bend}: {width: number; ground: number; bend: number}) {
  const edge = `M0 ${AIR + bend}Q${width / 2} ${AIR - bend} ${width} ${AIR + bend}`;
  const h = AIR + bend + ground;
  return (
    <Svg width={width} height={h} style={s.svg} pointerEvents="none">
      <Defs>
        <LinearGradient id="ground" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#08080f" />
          <Stop offset="1" stopColor="#050509" />
        </LinearGradient>
        <LinearGradient id="air" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={width} y2="0">
          {track.colors.map((c, i) => (
            <Stop key={c} offset={track.stops[i]} stopColor={c} />
          ))}
        </LinearGradient>
      </Defs>
      {[66, 50, 36, 24, 13].map(w => (
        <Path key={w} d={edge} stroke="url(#air)" strokeOpacity={0.022} strokeWidth={w} fill="none" />
      ))}
      <Path d={`${edge}V${h}H0Z`} fill="url(#ground)" />
      <Path d={edge} stroke={colors.edgeLine} strokeWidth={1.5} fill="none" />
    </Svg>
  );
});

/** What it holds comes up a little as it appears. */
export function Rise({children}: {children?: React.ReactNode}) {
  const x = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(x, {toValue: 1, duration: motion.in, easing: EASE, useNativeDriver: true}).start();
  }, [x]);
  return <Animated.View style={[s.wide, {opacity: x, transform: [{translateY: x.interpolate({inputRange: [0, 1], outputRange: [10, 0]})}]}]}>{children}</Animated.View>;
}

type TellProps = {title: string; sub?: React.ReactNode; face?: React.ReactNode; children?: React.ReactNode};
/** A page of the door: what it is about, a line if one is needed, and what stands under it. */
export function Tell({title, sub, face, children}: TellProps) {
  const {short, tiny} = useRoom();
  return (
    <View style={s.page}>
      {tiny ? null : face}
      <Rise>
        <Text style={face ? [s.faceName, short && s.faceNameShort] : [type.ask, short && s.askShort]} accessibilityRole="header">
          {title}
        </Text>
        {sub && !tiny ? <Text style={[type.body, s.sub]}>{sub}</Text> : null}
        {children}
      </Rise>
    </View>
  );
}

type Input = Omit<TextInputProps, 'value' | 'onChange' | 'onChangeText' | 'style'>;
type AskProps = Input &
  Omit<TellProps, 'children'> & {
    /** what a screen reader calls the field, when the title is not it */
    label?: string;
    /** what is in it already */
    start?: string;
    onChange?: (v: string) => void;
    /** what is typed, made what is meant: digits only, capitals */
    clean?: (v: string) => string;
    /** a password: hidden, with the word Show */
    secret?: boolean;
    /** a few letters and numbers */
    code?: boolean;
    /** under the field while nothing is wrong */
    note?: string | ((v: string) => string);
    /** what is wrong, and that it is on its way, when the page that asks keeps them itself */
    wrong?: string;
    busy?: boolean;
    /** a wrong answer empties the field */
    empties?: boolean;
    /** what the white arrow does, for a screen reader; `word`: a white button under the field instead */
    go?: string;
    word?: string;
    uiId?: string;
    /** answers with what is wrong, or nothing */
    onGo: (v: string) => Promise<string | null | void> | string | null | void;
    children?: React.ReactNode;
  };

/** One question with one field. Mount it with a `key` per question. */
export function Ask({title, sub, face, label, start = '', onChange, clean, secret, code, note, wrong, busy, empties, go = 'Continue', word, uiId, onGo, children, autoFocus = true, ...input}: AskProps) {
  const [v, setV] = useState(start);
  const now = useRef(start); // (what is typed, before it is drawn)
  const [own, setOwn] = useState('');
  const [sending, setSending] = useState(false);
  const [shown, setShown] = useState(false);
  const field = useRef<TextInput>(null);
  const gone = useRef(false);
  useEffect(() => () => void (gone.current = true), []);
  const bad = own || wrong || '';
  const waiting = sending || !!busy;
  const typed = (t: string) => {
    const next = clean ? clean(t) : t;
    now.current = next;
    setV(next);
    onChange?.(next);
    if (own) setOwn('');
  };
  const send = async () => {
    if (waiting) return;
    setOwn('');
    setSending(true);
    const said = await onGo(now.current);
    if (gone.current) return;
    setSending(false);
    setOwn(said || '');
  };
  // wrong: the field shakes its head and takes the keyboard back
  const x = useRef(new Animated.Value(0)).current;
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !waiting && bad) {
      if (empties) setV((now.current = ''));
      field.current?.focus();
      Animated.sequence(SHAKE.map(([to, ms]) => Animated.timing(x, {toValue: to, duration: ms, useNativeDriver: true}))).start();
    }
    was.current = waiting;
  }, [waiting, bad, empties, x]);
  const said = bad || (typeof note === 'function' ? note(v) : note) || ' ';
  return (
    <Tell title={title} sub={sub} face={face}>
      <Animated.View style={[s.field, {transform: [{translateX: x}]}]}>
        <Field
          ref={field}
          big
          code={code}
          wrong={!!bad}
          accessibilityLabel={label || title}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          submitBehavior="submit"
          disableFullscreenUI
          autoFocus={autoFocus}
          {...input}
          secureTextEntry={!!secret && !shown}
          value={v}
          onChangeText={typed}
          onSubmitEditing={send}
          right={
            <>
              {secret && v ? (
                <Tap uiId="signin.reveal" accessibilityRole="button" accessibilityLabel={shown ? 'Hide password' : 'Show password'} onPress={() => setShown(o => !o)} style={s.eye}>
                  <Text style={[type.buttonSmall, s.eyeWord]}>{shown ? 'Hide' : 'Show'}</Text>
                </Tap>
              ) : null}
              {word ? null : (
                <Tap uiId={uiId} accessibilityRole="button" accessibilityLabel={go} accessibilityState={{busy: waiting}} onPress={send} style={s.go}>
                  {waiting ? <ActivityIndicator size={18} color={colors.onPrimary} /> : <View style={s.on}><Icon name="back" size={22} color={colors.onPrimary} /></View>}
                </Tap>
              )}
            </>
          }
        />
      </Animated.View>
      <Text style={[type.small, s.note, !!bad && s.bad]} accessibilityLiveRegion={bad ? 'polite' : 'none'}>
        {said}
      </Text>
      {word ? <Btn primary label={word} uiId={uiId} busy={waiting} onPress={send} style={s.under} /> : null}
      {children}
    </Tell>
  );
}
const SHAKE = [[-7, 75], [5, 90], [-2, 75], [0, 60]];

/** A password being chosen: the rule, then how strong it is. `personal`: names that make it weak. */
export const newSecret = (personal: () => (string | null | undefined)[] = () => []) =>
  ({
    secret: true,
    note: (v: string) => (v ? passwordStrength(v, personal()).label : PASSWORD_HELP),
    maxLength: 128,
    autoComplete: 'new-password',
    textContentType: 'newPassword',
    importantForAutofill: 'yes',
  }) as const;
export const oldSecret = {secret: true, maxLength: 128, autoComplete: 'current-password', textContentType: 'password', importantForAutofill: 'yes'} as const;
export const nameField = {autoComplete: 'username', textContentType: 'username', importantForAutofill: 'yes', maxLength: 80} as const;

/** The quiet ways on under a question. */
export const Links = ({links}: {links: (Act | null | false | undefined)[]}) => (
  <View style={s.links}>{links.map(l => (l ? <Btn key={l.label} quiet small {...l} /> : null))}</View>
);

/** The white button of a page without a field. */
export const Next = (p: React.ComponentProps<typeof Btn>) => <Btn primary {...p} style={s.next} />;

/** What came of it, when it is not about a field. */
export const Say = ({children}: {children: string}) => (
  <Text style={[type.body, s.say]} accessibilityLiveRegion="polite">
    {children}
  </Text>
);

/** A code for another screen, or from one. */
export const Code = ({children}: {children: string | null}) => (
  <Text style={s.code} selectable maxFontSizeMultiplier={FIXED} accessibilityLabel={children ? children.replace(/-/g, '').split('').join(' ') : 'No code yet'}>
    {children || ' '}
  </Text>
);

/** Whose password it is. */
export const FACE = {big: 116, bigShort: 62};
export const BigFace = ({who}: Pick<React.ComponentProps<typeof Face>, 'who'>) => <Face who={who} size={useRoom().short ? FACE.bigShort : FACE.big} alive />;

/** Something somebody else has to do first. */
export function Wait({children}: {children: string}) {
  const x = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const to = (v: number) => Animated.timing(x, {toValue: v, duration: 1400, useNativeDriver: true, isInteraction: false});
    const loop = Animated.loop(Animated.sequence([to(0.35), to(1)]));
    loop.start();
    return () => loop.stop();
  }, [x]);
  return (
    <View style={s.wait} accessible accessibilityLabel={children}>
      <Animated.View style={[s.dot, {opacity: x}]} />
      <Text style={type.body}>{children}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  fill: {flex: 1},
  bar: {alignSelf: 'stretch', height: size.bar, justifyContent: 'center'},
  back: {marginLeft: -13},
  brand: {position: 'absolute', alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 10},
  mark: {width: 28, height: 28, borderRadius: 7},
  name: {color: colors.text, fontSize: 17, lineHeight: 24, fontWeight: '700', letterSpacing: -0.25},
  planet: {position: 'absolute', left: 0, right: 0, bottom: 0},
  svg: {position: 'absolute', left: 0, bottom: 0},
  foot: {position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'center'},

  page: {width: '100%', maxWidth: 420, alignItems: 'center'},
  wide: {width: '100%'},
  askShort: {fontSize: 24, lineHeight: 29},
  faceName: {color: colors.text, fontSize: 26, lineHeight: 33, fontWeight: '700', letterSpacing: -0.7, textAlign: 'center', marginTop: 12},
  faceNameShort: {fontSize: 19.2, lineHeight: 25, marginTop: 6},
  sub: {marginTop: 10, textAlign: 'center'},
  field: {marginTop: 24},
  eye: {height: size.tap, paddingHorizontal: 8, justifyContent: 'center'},
  eyeWord: {color: colors.textFaint},
  go: {width: size.tap, height: size.tap, borderRadius: radius.picture, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary},
  // (the same arrow as Back, turned round)
  on: {transform: [{scaleX: -1}]},
  note: {minHeight: 24, marginTop: 8, color: colors.textDim, textAlign: 'center'},
  bad: {color: colors.text},
  under: {marginTop: 10},
  next: {marginTop: 26},
  links: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: 8, marginTop: 8},
  say: {marginTop: 22, color: colors.text, textAlign: 'center'},
  code: {color: colors.text, fontSize: 43, lineHeight: 52, fontWeight: '700', letterSpacing: 3.9, textAlign: 'center', marginTop: 24},
  wait: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 26},
  dot: {width: 9, height: 9, borderRadius: 5, backgroundColor: colors.good},
});
