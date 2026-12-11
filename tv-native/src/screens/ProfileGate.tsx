// Profile picker. Lists the server's profiles as avatar tiles; an open profile
// is chosen with one press, a protected one prompts for its password. On
// success we persist the profile id + unlock token and hand control up.
//
// KIDS PROFILES (2026-10-08). A kids profile wears a "Kids" badge. Entering
// one writes a lock on this TV (storage.ts KidsLock); while that lock stands,
// opening any OTHER profile first asks for the household PIN, which the
// server checks (POST /api/kids/exit). Going back into the same kids profile
// — or into a stricter one — asks nothing. Separately, the server itself asks
// for the PIN before it opens a grown-up's profile that has no password
// (401 {pinRequired:true} from unlock); the same PIN view answers that.
import React, {useRef} from 'react';
import {
  View,
  Text,
  TextInput,
  Image,
  StyleSheet,
  ActivityIndicator,
  FlatList,
  BackHandler,
} from 'react-native';
import Focusable from '../components/Focusable';
import {imgSrc, Profile} from '../api';
import theme, {useTvMetrics} from '../theme';
// the wall's rules (shared with the phone's wall): what a tile press does, the
// password, the household PIN, the kids lock
import {useProfileWall} from '../profileWall';
import {ResetScreen} from './Reset';
// [play-on-tv] a phone's "Play on TV" while this wall is up (remote/wall.ts)
import {connect, disconnect} from '../realtime';
import {startWallTarget, stopWallTarget} from '../remote/wall';
import {clearPendingPlay} from '../remote/handoff';
import {askToPlay} from '../remote/protocol';

const {colors, radius, fontSize, spacing} = theme;

// A household can run 50+ profiles and a remote steps one tile at a time, so the
// picker is a GRID ordered with this TV's own profiles first — reaching any tile
// is a few D-pad presses instead of forty. (The web app solves the same problem
// with recents + a search box; a search box on a 10-foot UI means summoning the
// on-screen keyboard, so on TV the grid does that job without one.)
const TILE_W = 168;
const AVATAR = 104;

// No "change server" here: resolveServer() already walks the known candidates in
// parallel on boot and picks whichever answers, so a manual entry screen was a
// dead end that only ever got in the way.
export default function ProfileGate({
  onChosen,
  notice,
}: {
  // `sid` is the sign-in session the unlock of a CLAIMED profile mints
  // (prompt 10's silent migration) — null for open/unclaimed profiles.
  // `extra.mustReset`: the admin asked for a new password (App.tsx).
  onChosen: (profileId: string, token: string | null, sid?: string | null, extra?: {mustReset?: boolean; typed?: string | null}) => void;
  // why the wall is up again (a kick, a sign-out from another device)
  notice?: string;
}) {
  const {width, safeBottom} = useTvMetrics();
  const wall = useProfileWall(onChosen);
  const {
    profiles,
    ordered,
    loadError,
    pwFor,
    setPwFor,
    password,
    setPassword,
    pwError,
    busy,
    lock,
    pinFor,
    setPinFor,
    pin,
    setPin,
    pinError,
    setPinError,
    choose,
    onTile,
    submitPin,
    retry,
  } = wall;
  // [auth-round] "Forgot password?" on the password prompt: the reset, on its own screen
  const [forgot, setForgot] = React.useState(false);
  // the prompt's field shows that it has focus (a TextInput shows only its caret, and
  // the caret blinks) — as Search's field does; only a colour changes
  const [fieldOn, setFieldOn] = React.useState(false);

  // ---------- [play-on-tv] "Play on TV" from a phone while the wall is up ----------
  // This wall is a target too (remote/wall.ts): a phone sends a title, and the
  // wall opens the sender's profile exactly as its tile would (onTile) — straight
  // in, or the password / PIN prompt, which then says what it is for. Never
  // past a password or a PIN. `ask`: the title waiting behind the prompt.
  const [ask, setAsk] = React.useState<{profileId: string; title: string; who: string} | null>(null);
  const wallRef = React.useRef(wall);
  wallRef.current = wall;
  React.useEffect(() => {
    connect();
    startWallTarget(async (profileId, a) => {
      // the profiles may still be on their way (a TV just woken onto its wall)
      for (let i = 0; i < 30 && !wallRef.current.profiles; i++) await new Promise<void>(r => setTimeout(r, 100));
      const w = wallRef.current;
      const p = (w.profiles || []).find(x => x.id === profileId);
      if (!p) return 'missing';
      if (p.locked) return 'locked';
      setForgot(false);
      w.setPwFor(null);
      w.setPinFor(null);
      setAsk({profileId, ...a});
      return w.onTile(p);
    });
    return () => {
      // (stops being a target; the profile's own socket opens with SessionWiring)
      stopWallTarget();
      disconnect();
    };
  }, []);
  const clearAsk = React.useRef<(() => void) | null>(null);
  clearAsk.current = () => {
    clearPendingPlay();
    setAsk(null);
  };
  // The remote's Back on the password / PIN prompt does what the prompt's own Back
  // button does: back to the wall. Unhandled, it left the app altogether (Mi TV,
  // 2026-11-10). With the keyboard up, the system's Back closes the keyboard first.
  React.useEffect(() => {
    if (!pwFor && !pinFor) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (forgot) return false; // the reset screen answers its own Back
      clearAsk.current?.();
      if (pinFor) {
        setPinFor(null);
        setPin('');
        setPinError('');
      } else setPwFor(null);
      return true;
    });
    return () => sub.remove();
  }, [pwFor, pinFor, forgot, setPinFor, setPin, setPinError, setPwFor]);
  // Back from a prompt lands on the tile it was opened from, not on the first one
  // (the wall remounts when the prompt closes, and the first tile claimed focus).
  const promptFor = useRef<string | null>(null);
  if (pwFor) promptFor.current = pwFor.id;
  else if (pinFor) promptFor.current = pinFor.profile.id;
  // a tile pressed by hand: whatever a phone sent is not what is wanted
  const pressTile = (p: Profile) => {
    clearAsk.current?.();
    onTile(p);
  };
  // ---------- [/play-on-tv] ----------

  const cols = Math.max(
    3,
    Math.floor((width - 2 * spacing.pageX + spacing.lg) / (TILE_W + spacing.lg)),
  );

  // Not memoized on purpose: onTile closes over `choose`, which closes over the
  // `onChosen` prop, and a useCallback([]) here would freeze the first one —
  // a stale onChosen means picking a profile silently does nothing. This list is
  // a handful of static tiles, so there is nothing to gain by caching it.
  const renderTile = ({item: p, index}: {item: Profile; index: number}) => (
    <Focusable uiId="profile.pick"
      // .profile-tile:hover, :focus -> transform: scale(1.07)
      scaleTo={1.07}
      // index 0 is the profile this TV used last, so the remote starts there.
      hasTVPreferredFocus={promptFor.current && ordered?.some(x => x.id === promptFor.current) ? p.id === promptFor.current : index === 0}
      onPress={() => pressTile(p)}
      style={[styles.tile, p.locked && styles.tileLocked]}
      highlightColor={colors.surface}>
      <View style={[styles.avatar, {backgroundColor: p.color || colors.surfaceHover}]}>
        {p.avatarImage ? (
          <Image
            source={imgSrc(p.avatarImage) || undefined}
            style={styles.avatarImg}
            resizeMode="cover"
            fadeDuration={0}
          />
        ) : (
          <Text style={styles.avatarGlyph}>{p.avatar || '🍿'}</Text>
        )}
        {/* .profile-kids — the site's mark, same colours, same place */}
        {p.kids ? (
          <View style={styles.kidsBadge}>
            <Text style={styles.kidsBadgeText}>KIDS</Text>
          </View>
        ) : null}
      </View>
      <Text style={styles.tileName} numberOfLines={1}>
        {p.name}
        {p.locked ? '  🚫' : p.hasPassword ? '  🔒' : ''}
      </Text>
    </Focusable>
  );

  // The household PIN: leaving a kids profile, or opening a profile that has
  // no password. Same shape as the password view below — one field with the
  // system keyboard (numeric), OK on the remote submits.
  if (pinFor) {
    const from = lock && pinFor.mode === 'exit' ? (profiles || []).find(x => x.id === lock.id) : null;
    const playing = ask && ask.profileId === pinFor.profile.id ? ask : null; // [play-on-tv]
    return (
      <View style={styles.root}>
        <Text style={styles.heading}>{playing ? askToPlay('pin', playing.title) : pinFor.mode === 'exit' ? 'Children mode' : 'Grown-ups only'}</Text>
        <Text style={styles.sub}>
          {pinFor.mode === 'exit'
            ? `Enter the passcode to leave Children mode${from ? ` on “${from.name}”` : ''}.`
            : `“${pinFor.profile.name}” has no password, so the household PIN opens it.`}
        </Text>
        <TextInput
          style={[styles.input, fieldOn && styles.inputOn]}
          onFocus={() => setFieldOn(true)}
          onBlur={() => setFieldOn(false)}
          value={pin}
          onChangeText={t => setPin(t.replace(/\D/g, '').slice(0, 6))}
          secureTextEntry
          autoFocus
          keyboardType="number-pad"
          maxLength={6}
          placeholder={pinFor.mode === 'exit' ? 'Passcode' : 'PIN'}
          placeholderTextColor={colors.textFaint}
          onSubmitEditing={submitPin}
        />
        <View style={styles.row}>
          <Focusable uiId="profile.pin.submit" round light ring="violet" onPress={submitPin} style={styles.btnPrimary}>
            {busy ? (
              <ActivityIndicator color={colors.bg} />
            ) : (
              <Text style={styles.btnPrimaryText}>{pinFor.mode === 'exit' ? 'Unlock' : 'Open'}</Text>
            )}
          </Focusable>
          <Focusable
            round
            onPress={() => {
              clearAsk.current?.();
              setPinFor(null);
              setPin('');
              setPinError('');
            }}
            style={styles.btnGhost}>
            <Text style={styles.btnGhostText}>Back</Text>
          </Focusable>
        </View>
        {pinError ? <Text style={styles.error}>{pinError}</Text> : null}
      </View>
    );
  }

  if (forgot) {
    return (
      <ResetScreen
        onExit={() => setForgot(false)}
        onSignedIn={r => {
          if (!r.profile?.id || !r.profileToken) return;
          setForgot(false);
          setPwFor(null);
          onChosen(r.profile.id, r.profileToken, r.session || null, r.mustReset ? {mustReset: true, typed: null} : undefined);
        }}
      />
    );
  }

  // Password entry sub-view for a protected profile.
  if (pwFor) {
    const playing = ask && ask.profileId === pwFor.id ? ask : null; // [play-on-tv]
    return (
      <View style={styles.root}>
        <Text style={styles.heading}>{playing ? askToPlay('password', playing.title) : 'Enter password'}</Text>
        <Text style={styles.sub}>{playing ? `${pwFor.name} · sent from ${playing.who}` : pwFor.name}</Text>
        <TextInput
          style={[styles.input, fieldOn && styles.inputOn]}
          onFocus={() => setFieldOn(true)}
          onBlur={() => setFieldOn(false)}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoFocus
          placeholder="Password"
          placeholderTextColor={colors.textFaint}
          onSubmitEditing={() => choose(pwFor, password)}
        />
        <View style={styles.row}>
          {/* No hasTVPreferredFocus here: it fought the field's autoFocus and
              won, so the gate opened with Unlock highlighted and an empty
              password — press OK and you get "Wrong password" without ever
              having typed. The field is first in the tree, so it takes focus and
              the on-screen keyboard comes up straight away. */}
          <Focusable uiId="profile.unlock"
            round
            light
            ring="violet"
            onPress={() => choose(pwFor, password)}
            style={styles.btnPrimary}>
            {busy ? (
              <ActivityIndicator color={colors.bg} />
            ) : (
              <Text style={styles.btnPrimaryText}>Unlock</Text>
            )}
          </Focusable>
          <Focusable
            round
            onPress={() => {
              clearAsk.current?.();
              setPwFor(null);
            }}
            style={styles.btnGhost}>
            <Text style={styles.btnGhostText}>Back</Text>
          </Focusable>
          {/* [auth-round] reset it without the old one (ask #4) */}
          <Focusable uiId="profile.forgot" round onPress={() => setForgot(true)} style={styles.btnGhost}>
            <Text style={styles.btnGhostText}>Forgot password?</Text>
          </Focusable>
        </View>
        {pwError ? <Text style={styles.error}>{pwError}</Text> : null}
      </View>
    );
  }

  return (
    <View style={styles.rootTop}>
      {/* A FlatList grid, not a wrapped ScrollView: react-native-tvos scrolls a
          focused FlatList cell into view, which a plain ScrollView does not do
          reliably on Android TV — with many profiles the lower rows would be
          unreachable. Same reason Browse uses one. */}
      <FlatList
        key={`cols-${cols}`}
        data={ordered}
        numColumns={cols}
        keyExtractor={p => p.id}
        style={{paddingBottom: safeBottom}}
        contentContainerStyle={styles.gridContent}
        columnWrapperStyle={cols > 1 ? styles.gridRow : undefined}
        initialNumToRender={cols * 3}
        windowSize={5}
        ListHeaderComponent={
          <View>
            <Text style={[styles.heading, styles.headingGrid]}>Who's watching?</Text>
            {/* why the wall is up again: an admin's sign-out, a sign-out from another device */}
            {notice ? <Text style={styles.notice}>{notice}</Text> : null}
            {profiles === null && !loadError ? (
              <ActivityIndicator color={colors.text} style={{marginTop: spacing.lg}} />
            ) : null}
            {loadError ? <Text style={styles.error}>{loadError}</Text> : null}
            {/* A load failure used to leave this screen with NOTHING focusable —
                and with nothing focused, no key events reach JS at all, so the
                remote was completely dead and the only way out was force-quitting
                the app. A transient 500 here must always leave a Retry. */}
            {loadError && profiles === null ? (
              <Focusable
                round
                hasTVPreferredFocus
                onPress={retry}
                style={[styles.btnGhost, styles.retry]}>
                <Text style={styles.btnGhostText}>Try again</Text>
              </Focusable>
            ) : null}
          </View>
        }
        renderItem={renderTile}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // The password and PIN prompts. Top-aligned, not centred: the TV's keyboard rises
  // over the lower half of the screen, and with the prompt centred it covered Back
  // and "Forgot password?" and the foot of the field (Mi TV — an old finding, seen
  // again 2026-11-10). From the top, field and buttons sit clear above it.
  root: {
    flex: 1,
    backgroundColor: colors.bg,
    padding: spacing.pageX,
    justifyContent: 'flex-start',
  },
  // The grid is top-aligned: with many profiles it scrolls, so centring it would
  // shift every tile as the list grows.
  rootTop: {flex: 1, backgroundColor: colors.bg},
  gridContent: {paddingHorizontal: spacing.pageX, paddingTop: spacing.xl, paddingBottom: spacing.lg},
  gridRow: {gap: spacing.lg, marginBottom: spacing.lg},
  heading: {color: colors.text, fontSize: fontSize.hero, fontWeight: '900'},
  sub: {color: colors.textDim, fontSize: fontSize.row, marginTop: spacing.sm},
  // the wall's heading over the first row: the focused tile's ring (and its 1.07 scale)
  // ran up against the words (Mi TV, 2026-11-10)
  headingGrid: {marginBottom: spacing.md},
  tile: {
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.l,
    width: TILE_W,
  },
  tileLocked: {opacity: 0.45},
  avatar: {
    width: AVATAR,
    height: AVATAR,
    borderRadius: radius.l,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarGlyph: {fontSize: 48},
  // screens.css `.profile-kids`: a mint pill sitting on the avatar's lower edge
  kidsBadge: {
    position: 'absolute',
    bottom: -9,
    alignSelf: 'center',
    backgroundColor: '#86efac',
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  kidsBadgeText: {color: '#0b1a12', fontSize: 11, fontWeight: '800', letterSpacing: 0.8},
  avatarImg: {width: '100%', height: '100%', borderRadius: radius.l},
  tileName: {
    color: colors.text,
    fontSize: fontSize.body,
    fontWeight: '700',
    marginTop: spacing.md,
  },
  input: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.m,
    color: colors.text,
    fontSize: fontSize.row,
    paddingVertical: 16,
    paddingHorizontal: 22,
    maxWidth: 480,
    marginTop: spacing.lg,
  },
  inputOn: {borderColor: colors.focusRing},
  row: {flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg},
  retry: {alignSelf: 'flex-start', marginTop: spacing.md},
  // A white key: every Focusable that carries this also takes `light ring="violet"` —
  // the violet ring held off the fill by a gap. A plain white ring on white
  // could not be seen from the sofa.
  btnPrimary: {
    backgroundColor: colors.white,
    paddingVertical: 14,
    paddingHorizontal: 40,
    minWidth: 150,
    alignItems: 'center',
  },
  btnPrimaryText: {color: colors.bg, fontSize: fontSize.body, fontWeight: '800'},
  btnGhost: {
    backgroundColor: colors.surface,
    paddingVertical: 14,
    paddingHorizontal: 28,
    alignItems: 'center',
  },
  btnGhostText: {color: colors.text, fontSize: fontSize.body, fontWeight: '700'},
  error: {color: '#ff8080', fontSize: fontSize.small, marginTop: spacing.md},
  notice: {color: '#fbbf24', fontSize: fontSize.body, fontWeight: '700', marginTop: spacing.sm},
});
