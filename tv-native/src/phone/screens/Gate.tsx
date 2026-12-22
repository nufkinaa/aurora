// Who is watching: the faces, and the password of the one you press, in its place. Whoever used this phone
// last stands first and larger. What a press does and what every answer means is profileWall.ts, the TV's.
import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Animated, Keyboard, ScrollView, StyleSheet, Text, View, useWindowDimensions} from 'react-native';
import {Profile} from '../../api';
import {WORDS} from '../../authFlow';
import {OnChosen, useProfileWall} from '../../profileWall';
import AuthDoor from '../auth/AuthDoor';
import {Ask, BigFace, Door, FACE, Links, Next, oldSecret, Tell, useRoom} from '../auth/Door';
import {takeNextFace} from '../auth/state';
import {onAuthLink} from '../links';
import Bone from '../ui/Bone';
import Face from '../ui/Face';
import Field from '../ui/Field';
import Tap from '../ui/Tap';
import {colors, DISABLED, EASE, FIXED, size, space, type} from '../theme';

// from this many faces on: less sky, then a field to find one
const LOTS = 9;
const FIND = 13;
/** A word this long would be cut in two under its face in large letters. */
const LONG = /[^\s-]{9}/;
// (Android would sooner cut a long name in half than end a line at its hyphen)
const broken = (name: string) => (name || '').replace(/-/g, '-\u200b');
const digits = (t: string) => t.replace(/\D/g, '').slice(0, 6);

type Rect = {x: number; y: number; width: number};
const rectOf = (v: View | null): Rect | null => (v as unknown as {getBoundingClientRect?: () => Rect} | null)?.getBoundingClientRect?.() || null;

type PersonProps = {p: Profile; size: number; width?: number; big?: boolean; busy?: boolean; onPress: (p: Profile, at: Rect | null) => void};
function Person({p, size: face, width, big, busy, onPress}: PersonProps) {
  const at = useRef<View>(null);
  const {short} = useRoom();
  return (
    <Tap
      uiId="profile.pick"
      give={0.95}
      accessibilityRole="button"
      accessibilityLabel={[p.name, p.kids && 'Children', p.hasPassword && 'has a password', p.locked && 'locked'].filter(Boolean).join(', ')}
      accessibilityState={{busy: !!busy}}
      onPress={() => onPress(p, rectOf(at.current))}
      style={[s.person, {width}, p.locked ? s.locked : busy && s.busy]}>
      <View ref={at} collapsable={false}>
        <Face who={p} size={face} alive={big} />
      </View>
      <View style={s.names}>
        <Text style={big ? [s.bigName, short && s.bigNameShort] : s.name} numberOfLines={2} textBreakStrategy="simple" maxFontSizeMultiplier={big ? undefined : LONG.test(p.name || '') ? 1 : FIXED}>
          {broken(p.name)}
        </Text>
        {p.kids ? <Text style={s.child}>Children</Text> : null}
      </View>
    </Tap>
  );
}

/** The pressed face goes to the place where its password is asked. */
function Arriving({p, from}: {p: Profile; from: Rect | null}) {
  const at = useRef<View>(null);
  const x = useRef(new Animated.Value(1)).current;
  const [way, setWay] = useState<{x: number; y: number; k: number} | null>(null);
  useLayoutEffect(() => {
    const now = rectOf(at.current);
    if (!from || !now?.width) return;
    setWay({x: from.x + from.width / 2 - now.x - now.width / 2, y: from.y + from.width / 2 - now.y - now.width / 2, k: from.width / now.width});
    x.setValue(0);
    Animated.timing(x, {toValue: 1, duration: GLIDE, easing: EASE, useNativeDriver: true}).start();
    // (once: it arrives when the page does)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const to = (v: number, end = 0) => x.interpolate({inputRange: [0, 1], outputRange: [v, end]});
  return (
    <Animated.View ref={at} collapsable={false} style={way && {transform: [{translateX: to(way.x)}, {translateY: to(way.y)}, {scale: to(way.k, 1)}]}}>
      <BigFace who={p} />
    </Animated.View>
  );
}
const GLIDE = 380;

type Over = {start: 'signup' | 'forgot' | 'signin'; profile?: Profile; link?: string};

export default function Gate({onChosen, notice}: {onChosen: OnChosen; notice: string}) {
  const w = useProfileWall(onChosen);
  const {profiles, pwFor, pinFor, setPinFor, setPwFor, setPin, setPinError, onTile} = w;
  // a page of the door over the faces: asking for a profile, a forgotten password, Google's answer
  const [over, setOver] = useState<Over | null>(null);
  const [from, setFrom] = useState<Rect | null>(null);
  const [pressed, setPressed] = useState('');
  useEffect(() => (over ? undefined : onAuthLink(link => setOver({start: 'signin', link}))), [over]);
  const faces = useCallback(() => {
    Keyboard.dismiss(); // (there is no field among the faces; left alone it would stay up over them)
    setPinFor(null);
    setPwFor(null);
    setPin('');
    setPinError('');
  }, [setPinFor, setPwFor, setPin, setPinError]);

  // one was pressed already, in You
  const [next, setNext] = useState(takeNextFace);
  useEffect(() => {
    const p = next && profiles?.find(x => x.id === next && !x.locked);
    if (!p) return;
    setNext(null);
    onTile(p);
  }, [next, profiles, onTile]);

  // one person in the house: nothing to choose
  const only = profiles?.length === 1 ? profiles[0] : null;
  const asked = useRef(false);
  useEffect(() => {
    if (!only?.hasPassword || only.locked || asked.current) return;
    asked.current = true;
    onTile(only);
  }, [only, onTile]);

  const newHere = {label: 'New here? Ask for a profile', uiId: 'profile.add', onPress: () => setOver({start: 'signup'})};
  if (over) return <AuthDoor start={over.start} profile={over.profile} link={over.link} onLeave={() => (Keyboard.dismiss(), setOver(null))} onSignedIn={onChosen} />;

  if (pinFor) {
    const leaving = pinFor.mode === 'exit';
    const child = leaving && w.lock && profiles?.find(x => x.id === w.lock!.id);
    return (
      <Door back={faces}>
        <Ask
          key="pin"
          title={leaving ? 'Leave Children mode' : 'Grown-ups only'}
          sub={leaving ? `Its passcode, please${child ? ` (${child.name})` : ''}.` : `${pinFor.profile.name} has no password, so the household passcode opens it.`}
          label="Passcode"
          placeholder="Passcode"
          secret
          keyboardType="number-pad"
          importantForAutofill="no"
          clean={digits}
          onChange={setPin}
          empties
          wrong={w.pinError}
          busy={w.busy}
          go={leaving ? 'Leave' : 'Open'}
          uiId="profile.pin.submit"
          onGo={async () => void (await w.submitPin())}
        />
      </Door>
    );
  }
  if (pwFor)
    return (
      <Door back={only ? undefined : faces} foot={only ? newHere : null}>
        <Ask
          key={pwFor.id}
          title={pwFor.name}
          sub={only ? notice : null}
          face={<Arriving p={pwFor} from={from} />}
          label={`Password for ${pwFor.name}`}
          placeholder="Password"
          {...oldSecret}
          empties
          wrong={w.pwError}
          busy={w.busy}
          go="Open"
          uiId="profile.unlock"
          onGo={async v => {
            if (!v) return WORDS.noPassword;
            await w.choose(pwFor, v);
          }}>
          <Links links={[{label: 'Forgot your password?', uiId: 'profile.forgot', onPress: () => (Keyboard.dismiss(), setOver({start: 'forgot', profile: pwFor}))}, !only && {label: 'Someone else', onPress: faces}]} />
        </Ask>
      </Door>
    );
  if (!profiles && w.loadError)
    return (
      <Door>
        <Tell title="Can't reach Aurora" sub="Check your connection, or give it a moment.">
          <Next label="Try again" onPress={w.retry} />
        </Tell>
      </Door>
    );
  return (
    <Faces
      wall={w}
      notice={notice}
      foot={profiles ? newHere : null}
      waiting={w.busy ? pressed : ''}
      onPress={(p, at) => {
        setFrom(at);
        setPressed(p.id);
        onTile(p);
      }}
    />
  );
}

type FacesProps = {
  wall: ReturnType<typeof useProfileWall>;
  notice: string;
  foot: React.ComponentProps<typeof Door>['foot'];
  /** whose door is being opened */
  waiting: string;
  onPress: PersonProps['onPress'];
};
function Faces({wall: {profiles, ordered, recent, loadError}, notice, foot, waiting, onPress}: FacesProps) {
  const {width, height} = useWindowDimensions();
  const [find, setFind] = useState('');
  const scroller = useRef<ScrollView>(null);
  // (what is said stands at the top, and a long house is scrolled away from it)
  useEffect(() => {
    if (loadError) scroller.current?.scrollTo({y: 0, animated: true});
  }, [loadError]);

  const flat = height < 480;
  const last = ordered.find(p => !p.locked && recent.includes(p.id)) || (ordered.length === 1 ? ordered[0] : null);
  // (sideways the field would stand where the faces are)
  const many = !flat && ordered.length >= FIND;
  const q = find.trim().toLowerCase();
  const list = q ? ordered.filter(p => (p.name || '').toLowerCase().includes(q)) : ordered.filter(p => p !== last);
  // four across under the last one, three when nobody was here before
  const room = Math.min(width, 700) - 2 * space.page;
  const across = last || q ? 4 : 3;
  const gap = last || q ? 8 : 10;
  const cell = flat ? 104 : Math.floor((room - (across - 1) * gap) / across);
  const small = flat ? 66 : across === 4 ? 66 : 88;
  return (
    <Door foot={foot} lots={ordered.length >= LOTS} scroller={scroller}>
      <Text style={[s.say, !!(loadError || notice) && s.said]} accessibilityRole={loadError ? 'alert' : undefined} accessibilityLiveRegion="polite">
        {loadError || notice || ' '}
      </Text>
      {profiles ? null : (
        <View style={s.row}>
          {[0, 1, 2].map(i => (
            <Bone key={i} w={small} h={small} r={small / 3.6} style={{marginHorizontal: (cell - small) / 2}} />
          ))}
        </View>
      )}
      {last && !q ? <Person p={last} big size={flat ? FACE.bigShort : FACE.big} busy={waiting === last.id} onPress={onPress} /> : null}
      {many ? <Field value={find} onChangeText={setFind} onClear={() => setFind('')} icon="search" placeholder="Find your name" accessibilityLabel="Find your name" autoCorrect={false} autoCapitalize="none" returnKeyType="search" style={[s.find, !last && s.findFirst]} /> : null}
      <View style={[s.row, {maxWidth: room, columnGap: gap, rowGap: across === 4 ? 20 : 26}, (last || many) && {marginTop: flat ? 18 : many ? 26 : 34}]}>
        {list.map(p => (
          <Person key={p.id} p={p} size={small} width={cell} busy={waiting === p.id} onPress={onPress} />
        ))}
        {profiles && !list.length && q ? <Text style={[type.body, s.none]}>{`Nobody here is called “${find.trim()}”.`}</Text> : null}
      </View>
    </Door>
  );
}

const SAY = 26;
const s = StyleSheet.create({
  // (it takes its room from the sky above the faces)
  say: {...type.body, color: colors.text, textAlign: 'center', minHeight: SAY, marginTop: -SAY, marginBottom: 0, maxWidth: 420},
  said: {marginBottom: 14},
  row: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center'},
  person: {alignItems: 'center', gap: 9, minWidth: size.tap},
  locked: {opacity: DISABLED},
  busy: {opacity: 0.5},
  // (a name may use the room between two faces)
  names: {alignSelf: 'stretch', alignItems: 'center', marginHorizontal: -4},
  name: {color: colors.textDim, fontSize: 14.4, lineHeight: 18, fontWeight: '600', textAlign: 'center'},
  bigName: {color: colors.text, fontSize: 26, lineHeight: 33, fontWeight: '700', letterSpacing: -0.7, textAlign: 'center', marginTop: 3},
  bigNameShort: {fontSize: 19.2, lineHeight: 25, marginTop: 0},
  child: {color: colors.textFaint, fontSize: 12.8, lineHeight: 17, marginTop: 2},
  find: {width: '100%', maxWidth: 320, marginTop: 30},
  findFirst: {marginTop: 0},
  none: {paddingVertical: 20, textAlign: 'center'},
});
