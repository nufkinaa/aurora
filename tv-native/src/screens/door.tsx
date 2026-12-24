// The door: what every page has before somebody is in. One question at a time on the night, high enough
// that the TV's keyboard (it covers the lower 45 %) never hides the field or what is wrong with it.
import React, {useContext, useEffect, useRef, useState} from 'react';
import {NavigationContext} from '@react-navigation/native';
import {Animated, BackHandler, Image, StyleSheet, Text, TextInput, View} from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import Btn from '../components/Btn';
import Field from '../components/Field';
import Night from '../components/Night';
import {useFocusFallback} from '../focus';
import theme from '../theme';

const {colors, fontSize, spacing} = theme;
const MARK = require('../assets/logo-mark.png');

/** The remote's Back on a page of the door. null: this page is the floor, Back leaves the app. */
export function useBack(back: (() => void) | null) {
  const now = useRef(back);
  now.current = back;
  const on = !!back;
  const page = useContext(NavigationContext); // (none at the door)
  useEffect(() => {
    if (!on) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (page && !page.isFocused()) return false; // (another page lies over this one: Back is that one's)
      now.current?.();
      return true;
    });
    return () => sub.remove();
  }, [on, page]);
}

/** `down`: how far the page has gone down; the mark goes with it. */
export function Door({down, children}: {down?: Animated.Value; children?: React.ReactNode}) {
  return (
    <View style={styles.door}>
      <Night />
      <Animated.View style={[styles.brand, !!down && {transform: [{translateY: Animated.multiply(down, -1)}]}]} pointerEvents="none">
        <Image source={MARK} style={styles.mark} resizeMode="contain" fadeDuration={0} />
        <Text style={styles.name}>Aurora</Text>
      </Animated.View>
      {children}
    </View>
  );
}

const Head = ({title, sub, face}: {title: string; sub?: React.ReactNode; face?: React.ReactNode}) => (
  <>
    {face ? <View style={styles.face}>{face}</View> : null}
    <Text style={styles.title} numberOfLines={2} accessibilityRole="header">
      {title}
    </Text>
    {sub ? <Text style={styles.sub}>{sub}</Text> : null}
  </>
);

type Input = Omit<React.ComponentProps<typeof TextInput>, 'value' | 'onChange' | 'onChangeText' | 'style'>;

/** One question with one field. `onGo` answers with what is wrong, or nothing. Mount it with a `key` per
 *  question: a field takes the focus (and brings the keyboard) once, as it appears. */
export function Ask({
  title,
  sub,
  face,
  label,
  value,
  onChange,
  secret,
  shown: shownFirst = false,
  note,
  wrong,
  busy,
  go,
  uiId,
  onGo,
  children,
  under,
  ...input
}: Input & {
  title: string;
  sub?: React.ReactNode;
  face?: React.ReactNode;
  label: string;
  value: string;
  onChange: (v: string) => void;
  // A password: hidden, with a Show button beside the answer's.
  secret?: boolean;
  shown?: boolean;
  // Under the field while nothing is wrong.
  note?: string | null;
  // What is wrong, and that it is being sent, when the caller keeps them itself.
  wrong?: string;
  busy?: boolean;
  go: string;
  uiId?: string; // [analytics]
  onGo: (value: string, seen: boolean) => Promise<string | null | void> | string | null | void;
  // More buttons beside the answer's, and anything under them.
  children?: React.ReactNode;
  under?: React.ReactNode;
}) {
  const [own, setOwn] = useState('');
  const [sending, setSending] = useState(false);
  const [shown, setShown] = useState(shownFirst);
  const field = useRef<{requestTVFocus: () => void}>(null);
  const answer = useRef(null);
  // (the keyboard closing takes the focus off the field: it belongs on the answer then)
  useFocusFallback(answer);
  const gone = useRef(false);
  useEffect(
    () => () => {
      gone.current = true;
    },
    [],
  );
  const bad = own || wrong || '';
  const waiting = sending || !!busy;
  const send = async () => {
    if (waiting) return;
    setOwn('');
    setSending(true);
    const said = await onGo(value, shown);
    if (gone.current) return;
    setSending(false);
    setOwn(said || '');
  };
  // back to the field once it is known to be wrong
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !waiting && bad) field.current?.requestTVFocus();
    was.current = waiting;
  }, [waiting, bad]);
  return (
    <View style={[styles.column, !!face && styles.withFace]}>
      <Head title={title} sub={sub} face={face} />
      <View style={styles.field}>
        <Field
          nodeRef={field}
          accessibilityLabel={label}
          placeholder={label}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          selectionColor={colors.accent}
          {...input}
          secureTextEntry={!!secret && !shown}
          value={value}
          onChangeText={t => {
            onChange(t);
            if (own) setOwn('');
          }}
          onSubmitEditing={send}
          style={styles.input}
        />
      </View>
      <Text style={[styles.note, !!bad && styles.bad]} numberOfLines={2} accessibilityLiveRegion={bad ? 'polite' : 'none'}>
        {bad || note || ' '}
      </Text>
      <View style={styles.row}>
        <Btn ref={answer} uiId={uiId} primary label={go} busy={waiting} onPress={send} />
        {secret ? <Btn uiId="signin.reveal" label={shown ? 'Hide' : 'Show'} onPress={() => setShown(v => !v)} /> : null}
        {children}
      </View>
      {under}
    </View>
  );
}

/** Something that is said, with what can be done about it under it. `waiting`: what this page waits for. */
export function Tell({title, sub, wrong, waiting, children}: {title: string; sub?: React.ReactNode; wrong?: string; waiting?: string | null; children?: React.ReactNode}) {
  return (
    <View style={[styles.column, styles.tell]}>
      <Head title={title} sub={sub} />
      {wrong ? <Text style={[styles.sub, styles.bad]}>{wrong}</Text> : waiting ? <Wait>{waiting}</Wait> : null}
      <View style={[styles.row, styles.tellRow]}>{children}</View>
    </View>
  );
}

export const Wait = ({children}: {children: string}) => (
  <View style={styles.wait}>
    <View style={styles.dot} />
    <Text style={styles.waitText}>{children}</Text>
  </View>
);

/** A code for another screen: the picture to point a phone at, the address, and the code in large type. */
export function CodePage({title, notice, address, qr, code, wrong, waiting, children}: {title: string; notice?: string | null; address: string; qr: string | null; code: string | null; wrong?: string; waiting: string; children: React.ReactNode}) {
  const half = code && !code.includes('-') ? Math.ceil(code.length / 2) : 0;
  return (
    <View style={styles.codePage}>
      <View style={styles.codeWords}>
        <Text style={styles.codeTitle} accessibilityRole="header">
          {title}
        </Text>
        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        <Text style={styles.codeSub}>
          Point its camera at the square, or open <Text style={styles.address}>{address}</Text> and type
        </Text>
        <View style={styles.code} accessible accessibilityLabel={code ? code.split('').join(' ') : 'No code yet'}>
          {code
            ? (half ? [code.slice(0, half), code.slice(half)] : [code]).map((part, i) => (
                <Text key={i} style={styles.codeText}>
                  {part}
                </Text>
              ))
            : null}
        </View>
        {wrong ? <Text style={[styles.codeSub, styles.bad]}>{wrong}</Text> : <Wait>{waiting}</Wait>}
        <View style={styles.codeRow}>{children}</View>
      </View>
      <View style={styles.qr}>{qr ? <QRCode value={qr} size={QR} backgroundColor={colors.white} color={colors.bg} /> : null}</View>
    </View>
  );
}

const QR = 224;
const WIDE = 480;
const styles = StyleSheet.create({
  door: {flex: 1, backgroundColor: 'transparent'},
  brand: {position: 'absolute', left: spacing.pageX, top: spacing.pageY, flexDirection: 'row', alignItems: 'center', gap: 9},
  mark: {width: 24, height: 24},
  name: {color: colors.text, fontSize: 19, lineHeight: 25, fontWeight: '700', letterSpacing: -0.3},

  column: {width: WIDE, alignSelf: 'center', alignItems: 'center', paddingTop: 70},
  withFace: {paddingTop: 34},
  face: {marginBottom: 8},
  title: {color: colors.text, fontSize: 32, lineHeight: 38, fontWeight: '700', letterSpacing: -0.8, textAlign: 'center', marginHorizontal: -80},
  sub: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, textAlign: 'center', marginTop: 4},
  field: {alignSelf: 'stretch', marginTop: 12},
  input: {fontSize: 20, paddingVertical: 11, textAlign: 'center'},
  note: {color: colors.textDim, fontSize: 15, lineHeight: 20, minHeight: 20, textAlign: 'center', marginTop: 6},
  bad: {color: colors.bad},
  row: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 12},
  tell: {paddingTop: 140},
  tellRow: {marginTop: spacing.xl},

  wait: {flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: spacing.md},
  dot: {width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent},
  waitText: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22},

  codePage: {flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 72, paddingHorizontal: spacing.pageX},
  codeWords: {width: 460},
  codeTitle: {color: colors.text, fontSize: 36, lineHeight: 42, fontWeight: '700', letterSpacing: -1},
  codeSub: {color: colors.textDim, fontSize: 17, lineHeight: 25, marginTop: 8},
  notice: {color: colors.text, fontSize: 17, lineHeight: 25, fontWeight: '600', marginTop: 8},
  address: {color: colors.text, fontWeight: '700'},
  code: {flexDirection: 'row', gap: 18, minHeight: 66, marginTop: 6},
  codeText: {color: colors.text, fontSize: 54, lineHeight: 66, fontWeight: '700', fontVariant: ['tabular-nums']},
  codeRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 26},
  qr: {width: QR + 32, height: QR + 32, padding: 16, borderRadius: 24, backgroundColor: colors.white},
});
