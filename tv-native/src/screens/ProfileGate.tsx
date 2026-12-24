// "Who's watching?": the faces of this home, the last person who watched here first and larger. Somebody
// without a password goes straight in; a password is typed, or the phone says yes (PhoneCode). The rules
// (children mode's lock, the household passcode, what each answer means) are profileWall.ts's.
//
// A phone's "Play on TV" lands here too while this page is up (remote/wall.ts): it opens the sender's face
// as a press would, never past a password or a passcode, which then say what they are for.
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Animated, FlatList, StyleSheet, Text, View} from 'react-native';
import Btn from '../components/Btn';
import Face from '../components/Face';
import Focusable from '../components/Focusable';
import Skeleton from '../components/Skeleton';
import {ErrorState} from '../components/States';
import {Profile} from '../api';
import {OnChosen, useProfileWall} from '../profileWall';
import {connect, disconnect} from '../realtime';
import {clearPendingPlay} from '../remote/handoff';
import {askToPlay} from '../remote/protocol';
import {startWallTarget, stopWallTarget} from '../remote/wall';
import theme, {useTvMetrics} from '../theme';
import {Ask, Door, useBack} from './door';
import {ResetScreen} from './Reset';
import {PhoneCode, useFinish} from './SignIn';

const {colors, fontSize, spacing} = theme;
const BIG = 138;
const SMALL = 92;
const CELL = 123;
const RING = 4;

const FaceOf = ({p, size, alive}: {p: Profile; size: number; alive?: boolean}) => <Face name={p.name} uri={p.avatarImage} emoji={p.avatar} color={p.color} size={size} alive={alive} />;

// Somebody of the house. The face in focus looks back.
function Person({p, size, claim, onFocus, onPress}: {p: Profile; size: number; claim: boolean; onFocus?: () => void; onPress: (p: Profile) => void}) {
  const [here, setHere] = useState(false);
  return (
    <View style={[{width: size === BIG ? undefined : CELL}, styles.person, p.locked && styles.locked]}>
      <Focusable
        uiId="profile.pick"
        scaleTo={1.07}
        hasTVPreferredFocus={claim}
        accessibilityLabel={p.kids ? `${p.name}, children mode` : p.name}
        onFocusChange={on => {
          setHere(on);
          if (on) onFocus?.();
        }}
        onPress={() => onPress(p)}
        style={{padding: RING, borderRadius: size / 2 + RING + 3}}>
        <FaceOf p={p} size={size} alive={here} />
      </Focusable>
      <Text style={[styles.name, size === BIG && styles.nameBig]} numberOfLines={1}>
        {p.name}
      </Text>
    </View>
  );
}

export default function ProfileGate({onChosen, notice}: {
  // `sid`: the session a claimed profile's unlock mints. `extra.mustReset`: a new password is due.
  onChosen: OnChosen;
  // why this page is up again (a kick, a sign-out from another device)
  notice?: string;
}) {
  const {width, safeBottom} = useTvMetrics();
  const wall = useProfileWall(onChosen);
  const {profiles, ordered, loadError, pwFor, setPwFor, password, setPassword, pwError, busy, lock, pinFor, setPinFor, pin, setPin, pinError, setPinError, choose, onTile, submitPin, retry} = wall;
  // in place of the password: its reset, or the phone
  const [instead, setInstead] = useState<'forgot' | 'phone' | null>(null);
  const {finish, done} = useFinish(onChosen);

  const listRef = useRef<FlatList<Profile>>(null);
  // (further down the heading goes out before the screen's edge cuts through its letters)
  const down = useRef(new Animated.Value(0)).current;

  // the title a phone sent, waiting behind the question
  const [ask, setAsk] = useState<{profileId: string; title: string; who: string} | null>(null);
  const wallRef = useRef(wall);
  wallRef.current = wall;
  useEffect(() => {
    connect();
    startWallTarget(async (profileId, a) => {
      // (a TV just woken: the faces may still be on their way; one that was on before the server: asked for again)
      if (wallRef.current.loadError) wallRef.current.retry();
      for (let i = 0; i < 30 && !wallRef.current.profiles; i++) await new Promise<void>(r => setTimeout(r, 100));
      if (!wallRef.current.profiles) return 'error';
      const w = wallRef.current;
      const sender = (list: Profile[] | null) => list?.find(x => x.id === profileId);
      // (nobody we know: they came to this home since the faces were read)
      const p = sender(w.profiles) || (await w.read().then(now => sender(now.list), () => undefined));
      if (!p) return 'missing';
      setInstead(null);
      w.setPwFor(null);
      w.setPinFor(null);
      setAsk({profileId, ...a});
      return w.onTile(p);
    });
    return () => {
      stopWallTarget();
      disconnect();
    };
  }, []);

  // Back from a question: to the faces, on the one that was pressed
  const promptFor = useRef<string | null>(null);
  if (pwFor) promptFor.current = pwFor.id;
  else if (pinFor) promptFor.current = pinFor.profile.id;
  const forgetAsk = () => {
    clearPendingPlay();
    setAsk(null);
  };
  const back = useCallback(() => {
    if (instead === 'phone') return setInstead(null);
    forgetAsk();
    setPinFor(null);
    setPin('');
    setPinError('');
    setPwFor(null);
  }, [instead, setPinFor, setPin, setPinError, setPwFor]);
  useBack((pwFor || pinFor) && instead !== 'forgot' ? back : null);
  const press = (p: Profile) => {
    // (pressed by hand: what a phone sent is not what is wanted)
    forgetAsk();
    onTile(p);
  };

  if (pinFor) {
    const leaving = pinFor.mode === 'exit';
    const child = leaving && lock ? (profiles || []).find(x => x.id === lock.id) : null;
    const playing = ask && ask.profileId === pinFor.profile.id ? ask : null;
    return (
      <Door>
        <Ask
          key="pin"
          title={playing ? askToPlay('pin', playing.title) : leaving ? 'Leave Children mode' : 'Grown-ups only'}
          sub={leaving ? `Its passcode, please${child ? ` (${child.name})` : ''}.` : `${pinFor.profile.name} has no password, so the household passcode opens it.`}
          label="Passcode"
          secret
          value={pin}
          onChange={t => setPin(t.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad"
          maxLength={6}
          wrong={pinError}
          busy={busy}
          go={leaving ? 'Leave' : 'Open'}
          uiId="profile.pin.submit"
          onGo={async () => {
            await submitPin();
          }}
        />
      </Door>
    );
  }
  if (pwFor && instead === 'forgot') {
    return (
      <ResetScreen
        who={{profileId: pwFor.id, name: pwFor.name}}
        onExit={() => setInstead(null)}
        onSignedIn={r => finish(r)}
      />
    );
  }
  if (pwFor && instead === 'phone') {
    return (
      <Door>
        <PhoneCode title="Sign in with your phone" admin="the admin" finish={finish} done={done}>
          <Btn label="Type the password" hasTVPreferredFocus onPress={back} />
        </PhoneCode>
      </Door>
    );
  }
  if (pwFor) {
    const playing = ask && ask.profileId === pwFor.id ? ask : null;
    return (
      <Door>
        <Ask
          key={`pw:${pwFor.id}`}
          title={playing ? askToPlay('password', playing.title) : pwFor.name}
          sub={playing ? `${pwFor.name}, sent from ${playing.who}` : null}
          face={<FaceOf p={pwFor} size={64} />}
          label="Password"
          secret
          value={password}
          onChange={setPassword}
          wrong={pwError}
          busy={busy}
          go="Sign in"
          uiId="profile.unlock"
          onGo={async v => {
            if (!v) return 'Type your password.';
            await choose(pwFor, v);
          }}>
          <Btn uiId="signin.mode.qr" label="Use your phone" onPress={() => setInstead('phone')} />
          <Btn uiId="profile.forgot" label="Forgot it?" onPress={() => setInstead('forgot')} />
        </Ask>
      </Door>
    );
  }

  const list = ordered || [];
  const first = list[0];
  const cols = Math.floor((width - 2 * spacing.pageX) / CELL);
  const backAt = promptFor.current ? list.findIndex(p => p.id === promptFor.current) : 0;
  const start = Math.max(0, backAt);
  const toTop = () => listRef.current?.scrollToOffset({offset: 0, animated: true});
  return (
    <Door down={down}>
      {loadError && profiles === null ? (
        <View style={styles.middle}>
          <ErrorState message="Can't reach Aurora" detail={loadError} edgeLeft={false} onAction={retry} />
        </View>
      ) : (
        // (a list, not a scroll view: it brings the focused face into view by itself)
        <Animated.FlatList
          ref={listRef}
          onScroll={Animated.event([{nativeEvent: {contentOffset: {y: down}}}], {useNativeDriver: true})}
          scrollEventThrottle={16}
          key={cols}
          data={list.slice(1)}
          numColumns={cols}
          keyExtractor={p => p.id}
          contentContainerStyle={{paddingHorizontal: spacing.pageX, paddingBottom: safeBottom}}
          columnWrapperStyle={styles.row}
          initialNumToRender={Math.max(3, Math.ceil(start / cols) + 1)}
          windowSize={5}
          showsVerticalScrollIndicator={false}
          ListHeaderComponent={
            <View style={styles.top}>
              <Animated.Text style={[styles.title, {opacity: down.interpolate({inputRange: [30, 70], outputRange: [1, 0], extrapolate: 'clamp'})}]}>Who's watching?</Animated.Text>
              <Text style={[styles.say, !!loadError && styles.bad]} numberOfLines={1}>
                {loadError || notice || ' '}
              </Text>
              {first ? <Person p={first} size={BIG} claim={start === 0} onFocus={toTop} onPress={press} /> : <Skeleton width={BIG} height={BIG} round={BIG / 2} />}
            </View>
          }
          renderItem={({item, index}) => <Person p={item} size={SMALL} claim={index + 1 === start} onPress={press} />}
        />
      )}
    </Door>
  );
}

const styles = StyleSheet.create({
  middle: {flex: 1, justifyContent: 'center'},
  top: {alignItems: 'center', paddingTop: 40, paddingBottom: spacing.lg},
  title: {color: colors.text, fontSize: 36, lineHeight: 42, fontWeight: '700', letterSpacing: -1},
  say: {color: colors.textDim, fontSize: fontSize.body, lineHeight: 22, marginTop: 2, marginBottom: spacing.sm},
  bad: {color: colors.bad},
  row: {justifyContent: 'center', marginBottom: spacing.md},
  person: {alignItems: 'center'},
  locked: {opacity: 0.45},
  name: {color: colors.text, fontSize: fontSize.body, lineHeight: 22, fontWeight: '600', marginTop: 4, maxWidth: CELL - 8, textAlign: 'center'},
  nameBig: {fontSize: 22, lineHeight: 28, fontWeight: '700', maxWidth: 320},
});
