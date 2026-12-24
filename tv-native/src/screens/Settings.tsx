// Settings: five groups at the left, the lines of the one you rest on at the right. A line switches, or
// opens a panel to choose from. What follows the person goes to their profile (personPrefs.ts), the rest
// stays on this TV.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {BackHandler, Image, ScrollView, StyleSheet, Text, TVFocusGuideView, View} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useFocusEffect, useIsFocused} from '@react-navigation/native';
import Focusable from '../components/Focusable';
import {KeepInViewProvider, RevealBox, useKeepInView, useReveal} from '../components/KeepInView';
import Line, {LineProps} from '../components/Line';
import NavRail from '../components/NavRail';
import {Group} from '../components/Sheet';
import {api, artSrc, getSession, homeNow, setSession} from '../api';
import {useApp} from '../AppContext';
import {soundOf, soundPrefs, Sound, SOUNDS} from '../audioFx';
import {ageWords} from '../childMode';
import {useFocusFallback} from '../focus';
import {askNotificationPermission, setDownloadNotices} from '../homeScreen';
import {useMe, useNewUnseen} from '../navSection';
import {RootStackParamList} from '../navigation';
import {openActions, openChoose, openJoinParty, openReport, openUpdate} from '../overlay';
import {isLite} from '../perfTier';
import {CueText, useAudioFx} from '../playerOptions';
import {setTvName, systemName, TV_NAMES} from '../remote/identity';
import {useTvName} from '../remote/useTvName';
import {ANY_LANG, BEHIND, behindOf, behindPrefs, COLOURS, LANGS, Option, SIZES, useHouse, usePrefs} from '../settings';
import {Prefs, saveAuthSession} from '../storage';
import {cueLook, readStyle} from '../subStyle';
import theme, {useTvMetrics} from '../theme';
import {showToast} from '../toast';
import {APP_VERSION, checkForUpdate, UpdateInfo} from '../update';
import {pageLine} from '../downloadsPage';
import {useMyDownloads} from '../useMyDownloads';
import {useRouteShown} from '../useRouteShown';

const {colors, fontSize, radius, spacing} = theme;

type Part = 'account' | 'watching' | 'subtitles' | 'downloads' | 'tv';
const PARTS: {id: Part; label: string}[] = [
  {id: 'account', label: 'Account'},
  {id: 'watching', label: 'Watching'},
  {id: 'subtitles', label: 'Subtitles'},
  {id: 'downloads', label: 'Downloads'},
  {id: 'tv', label: 'This TV'},
];

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;
type Shared = {
  prefs: Prefs;
  save: (values: Partial<Prefs>) => void;
  kid: number | null; // the age Children mode allows
  navigation: Props['navigation'];
  profileId: string;
};

// A line of the right side: it keeps itself inside the picture as focus walks down.
function Row(props: LineProps) {
  const [box, onFocused] = useReveal();
  return (
    <RevealBox boxRef={box}>
      <Line {...props} onFocusChange={onFocused} />
    </RevealBox>
  );
}
const Switch = ({on, set, ...line}: Omit<LineProps, 'on' | 'value' | 'onPress'> & {on: boolean; set: (on: boolean) => void}) => (
  <Row {...line} value={on ? 'On' : 'Off'} onPress={() => set(!on)} />
);
function Choice({label, sub, options, value, set, uiId}: {label: string; sub?: string; options: Option[]; value: string; set: (id: string) => void; uiId?: string}) {
  return <Row uiId={uiId} label={label} sub={sub} value={options.find(o => o.id === value)?.label} onPress={() => openChoose({title: label, options, value, onPick: set})} />;
}

export default function Settings({navigation}: Props) {
  const {profileId} = useApp();
  const {safeBottom} = useTvMetrics();
  const me = useMe(profileId);
  const newUnseen = useNewUnseen();
  const kid = me?.kids ? me.kids.maxAge : null;
  useRouteShown(true);

  const [part, setPart] = useState<Part>('account');
  const {prefs, save} = usePrefs();
  // (asked for with the page: its lines are there when their group opens)
  const house = useHouse(profileId, kid === null);

  // Back from a line goes to its group, from there out.
  const chosen = useRef<{requestTVFocus?: () => void} | null>(null);
  const lines = useRef<{requestTVFocus?: () => void} | null>(null);
  const inside = useRef(false);
  useFocusFallback(chosen);
  useFocusEffect(
    useCallback(() => {
      const s = BackHandler.addEventListener('hardwareBackPress', () => {
        if (!inside.current || !chosen.current?.requestTVFocus) return false;
        chosen.current.requestTVFocus();
        return true;
      });
      return () => s.remove();
    }, []),
  );

  const scroll = useRef<ScrollView>(null);
  const keep = useKeepInView(scroll, TOP);
  const reveal = useCallback(
    (box: View | null) => {
      inside.current = true;
      keep.reveal(box);
    },
    [keep],
  );

  const shared: Shared = {prefs, save, kid, navigation, profileId};
  return (
    <View style={styles.root}>
      <NavRail active="settings" />
      <View style={styles.side}>
        <Text style={styles.title}>Settings</Text>
        <TVFocusGuideView autoFocus trapFocusUp trapFocusDown style={styles.parts}>
          {PARTS.filter(p => kid === null || p.id !== 'downloads').map(p => {
            const on = p.id === part;
            return (
              <Focusable
                key={p.id}
                ref={on ? (chosen as never) : undefined}
                uiId="settings.group"
                noScale
                edgeLeft
                // (as the page comes, and never again: asked for as the group opens, it took the focus back
                // from somebody already on the next one)
                hasTVPreferredFocus={p.id === PARTS[0].id}
                accessibilityLabel={on ? `${p.label}, chosen` : p.label}
                // (its lines are beside it already; OK goes to them, as RIGHT does)
                onPress={() => lines.current?.requestTVFocus?.()}
                onFocusChange={f => {
                  if (!f) return;
                  inside.current = false;
                  setPart(p.id);
                }}
                style={styles.part}
                invert={ink => (
                  <>
                    <Text style={[styles.partText, {color: ink === colors.bg || on ? ink : colors.textDim}]}>{p.label}</Text>
                    {p.id === 'tv' && newUnseen ? <View style={styles.dot} /> : null}
                  </>
                )}
              />
            );
          })}
        </TVFocusGuideView>
      </View>
      <TVFocusGuideView key={part} ref={lines as never} autoFocus trapFocusUp trapFocusDown trapFocusRight style={styles.pane}>
        <ScrollView ref={scroll} {...keep.scrollProps} fadingEdgeLength={FADE} showsVerticalScrollIndicator={false} contentContainerStyle={[styles.lines, {paddingBottom: safeBottom + spacing.lg}]}>
          <KeepInViewProvider value={reveal}>
            {part === 'account' ? <Account {...shared} /> : null}
            {part === 'watching' ? <Watching {...shared} people={house} /> : null}
            {part === 'subtitles' ? <Subtitles {...shared} /> : null}
            {part === 'downloads' ? <Downloads {...shared} /> : null}
            {part === 'tv' ? <ThisTv {...shared} newUnseen={newUnseen} /> : null}
          </KeepInViewProvider>
        </ScrollView>
      </TVFocusGuideView>
    </View>
  );
}

function Account({prefs, save, kid, navigation}: Shared) {
  const {switchProfile} = useApp();
  const signOut = async () => {
    // (at once: a server that does not answer keeps nobody signed in here)
    api.logout().catch(() => {});
    setSession(null);
    await saveAuthSession(null);
    switchProfile();
  };
  return (
    <>
      <Row
        uiId="child.open"
        label={kid === null ? 'Children mode' : 'Leave Children mode'}
        sub={kid === null ? 'Only what suits a child, on every device signed in as you.' : 'Takes the passcode.'}
        value={kid === null ? 'Off' : ageWords(kid)}
        onPress={() => navigation.navigate('ChildMode')}
      />
      {kid === null ? (
        <>
          <Row uiId="settings.face" label="Your face" sub="One of Aurora's characters, or another." onPress={() => navigation.navigate('YourFace')} />
          <Switch uiId="settings.usagestats" label="Help improve Aurora" sub="Shares which buttons you use. Never what you watch, search or type." on={prefs.usageStats} set={usageStats => save({usageStats})} />
          {getSession() ? (
            <Row
              uiId="settings.signout"
              label="Sign out on this TV"
              danger
              onPress={() =>
                openActions({
                  title: 'Sign out on this TV?',
                  sub: 'Coming back takes the code or your password.',
                  items: [
                    {label: 'Sign out', danger: true, onPress: signOut},
                    {label: 'Stay signed in', onPress: () => {}},
                  ],
                })
              }
            />
          ) : null}
          <Text style={styles.hint}>Your name, a photo and your password: on your phone or the website.</Text>
        </>
      ) : null}
    </>
  );
}

function Watching({prefs, save, kid, navigation, people}: Shared & {people: ReturnType<typeof useHouse>}) {
  const {house, muted} = people;
  // (the line stays while you are here, also when the last one is heard again: focus stands on it)
  const [hadMuted, setHadMuted] = useState(muted.length > 0);
  if (muted.length && !hadMuted) setHadMuted(true);
  return (
    <>
      <Switch uiId="settings.autoplay" label="Play the next episode by itself" sub="It starts a few seconds after the credits begin." on={prefs.autoplayNext} set={autoplayNext => save({autoplayNext})} />
      <Switch uiId="settings.skipintros" label="Always skip intros" sub="Recaps too. You can always go back." on={prefs.skipIntros} set={skipIntros => save({skipIntros})} />
      {kid === null ? (
        <Switch uiId="settings.smartnext" label="Have the next episode ready" sub="Aurora fetches it while you watch, so it starts at once." on={prefs.smartDownloads} set={smartDownloads => save({smartDownloads})} />
      ) : null}
      {isLite() ? null : <Switch uiId="settings.trailers" label="Trailers on Home" sub="What Aurora suggests shows its trailer after a few seconds, without sound." on={prefs.homeTrailers} set={homeTrailers => save({homeTrailers})} />}
      <Group>What you like</Group>
      <Row uiId="settings.taste" label="Pick a few you loved" sub="Home learns from them." onPress={() => navigation.push('Taste')} />
      <Row uiId="settings.history" label="What you've watched" onPress={() => navigation.push('Watched')} />
      <Row uiId="settings.wrapped" label="Your year in Aurora" sub="Your hours, your number one, and what kind of viewer you are." onPress={() => navigation.push('Wrapped')} />
      {house && kid === null ? (
        <>
          <Switch uiId="settings.hh.toggle" label="Let people recommend to you" sub="Movies and shows from the others here, on your Home." on={house.on} set={people.recommend} />
          <Row uiId="settings.hh.sent" label="What you recommended" sub="And what came of it." onPress={() => navigation.push('Household', {tab: 'sent'})} />
          {hadMuted && house.on ? (
            <Row
              uiId="settings.hh.mute"
              label="People you muted"
              value={muted.length ? String(muted.length) : 'Nobody'}
              onPress={() =>
                muted.length &&
                openChoose({
                  title: 'Hear from them again?',
                  sub: "What they recommend does not reach you. They aren't told.",
                  options: muted.map(p => ({id: p.id, label: p.name})),
                  value: '',
                  onPick: people.hearAgain,
                })
              }
            />
          ) : null}
        </>
      ) : null}
      <Group>With others</Group>
      <Row uiId="settings.party" label="Join somebody's movie" sub="With the four letters on their screen." onPress={openJoinParty} />
    </>
  );
}

const CUE = {S: 18, M: 24, L: 30, XL: 36};

function Subtitles({prefs, save, profileId}: Shared) {
  const look = readStyle(prefs);
  // (what this TV can do, not what the last film's sound was)
  const cannot = useAudioFx(prefs.nightMode, prefs.dialogueBoost, {perFilm: false});
  return (
    <>
      <Switch uiId="settings.subs.auto" label="Start with subtitles on" on={prefs.subsDefault} set={subsDefault => save({subsDefault})} />
      <Choice
        uiId="settings.subs.lang"
        label="Your language"
        sub="Aurora finds them when a title has none."
        options={[ANY_LANG, ...LANGS]}
        value={prefs.subLang}
        set={id => save({subLang: id as Prefs['subLang'], ...(prefs.subLang2 === id ? {subLang2: 'none'} : {})})}
      />
      {prefs.subLang === 'any' ? null : (
        <Choice uiId="settings.subs.lang" label="If there is none" options={[{id: 'none', label: 'Any language'}, ...LANGS.filter(l => l.id !== prefs.subLang)]} value={prefs.subLang2} set={id => save({subLang2: id as Prefs['subLang2']})} />
      )}
      <Group>How they look</Group>
      <Sample prefs={prefs} profileId={profileId} />
      <Choice uiId="settings.subs.size" label="Size" options={SIZES} value={look.subSize} set={id => save({subSize: id as Prefs['subSize']})} />
      <Choice uiId="settings.subs.color" label="Colour" options={COLOURS} value={look.subColor} set={id => save({subColor: id as Prefs['subColor']})} />
      <Choice uiId="settings.subs.bg" label="Behind the words" options={BEHIND} value={behindOf(look)} set={id => save(behindPrefs(id))} />
      <Switch uiId="settings.subs.weight" label="Bold letters" on={look.subWeight === 'bold'} set={on => save({subWeight: on ? 'bold' : 'normal'})} />
      <Switch uiId="settings.subs.pos" label="A little higher" sub="Clear of words that are part of the picture." on={look.subPos === 'raised'} set={on => save({subPos: on ? 'raised' : 'lower'})} />
      <Group>Sound</Group>
      {cannot ? (
        <Row label="How a movie sounds" sub={cannot} value="Normal" off />
      ) : (
        <Choice uiId="settings.sound" label="How a movie sounds" options={SOUNDS} value={soundOf(prefs)} set={id => save(soundPrefs(id as Sound))} />
      )}
    </>
  );
}

// The two lines as the player draws them, on a picture of a movie on Home.
const Sample = React.memo(function Sample({prefs, profileId}: {prefs: Prefs; profileId: string}) {
  const [film] = useState(() => homeNow(profileId)?.rows.flatMap(r => r.items).find(x => x.type === 'movie' && x.imdbId)?.imdbId);
  const look = useMemo(() => cueLook(prefs), [prefs]);
  const src = artSrc(film && `https://images.metahub.space/background/medium/${film}/img`, PANE).src;
  const size = CUE[prefs.subSize];
  return (
    <View style={[styles.sample, prefs.subPos === 'raised' && styles.sampleHigh]} importantForAccessibility="no-hide-descendants">
      {src ? <Image source={src} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0} /> : null}
      <CueText text="This is how subtitles look" sizePx={size} look={look} />
      <CueText text="כך נראות הכתוביות" sizePx={size} look={look} />
    </View>
  );
});

function Downloads({prefs, save, navigation, profileId}: Shared) {
  const {jobs, progress} = useMyDownloads(profileId, useIsFocused());
  const counts = jobs ? pageLine([...jobs.values()], progress) : '';
  const [refused, setRefused] = useState(false);
  return (
    <>
      <Row uiId="settings.downloads" label="What you asked for" value={counts} onPress={() => navigation.push('Downloads')} />
      {/* one switch for two: the person's, on every device, and this TV's own notice */}
      <Switch
        uiId="settings.ready"
        label="Tell me when something is ready"
        sub={refused ? "This TV keeps Aurora's notices off: Settings, Apps, Aurora." : 'Only what you asked for.'}
        on={prefs.readyNotice && prefs.downloadNotices}
        set={on => {
          save(on ? {readyNotice: true, downloadNotices: true} : {readyNotice: false});
          if (!on) return setRefused(false);
          setDownloadNotices(true);
          askNotificationPermission(true).then(ok => setRefused(!ok));
        }}
      />
      <Switch uiId="settings.tidy" label="Tidy up after me" sub="What Aurora fetched by itself goes once you've watched it." on={prefs.smartCleanup} set={smartCleanup => save({smartCleanup})} />
    </>
  );
}

function ThisTv({prefs, save, navigation, newUnseen}: Shared & {newUnseen: boolean}) {
  const rate = prefs.matchFrameRate !== 'off';
  const surround = prefs.surround !== 'stereo';
  // "Automatic" is one word for the two under it
  const [byHand, setByHand] = useState(!rate || !surround);
  const open = byHand || !rate || !surround;
  const name = useTvName();
  const [system, setSystem] = useState<string | null>(null);
  const [update, setUpdate] = useState<UpdateInfo | null | 'asking'>(null);
  useEffect(() => {
    let live = true;
    systemName().then(n => live && setSystem(n));
    checkForUpdate().then(u => live && setUpdate(u || null));
    return () => {
      live = false;
      gone.current = true;
    };
  }, []);
  const gone = useRef(false);
  const look = async () => {
    if (update === 'asking') return;
    if (update) return openUpdate(update);
    setUpdate('asking');
    const u = await checkForUpdate();
    setUpdate(u || null);
    if (!u) showToast(u === null ? 'You have the newest version' : "Can't reach Aurora. Check your connection and try again.");
    // (Back meanwhile, and a film: the panel does not come up over it)
    else if (!gone.current && navigation.isFocused()) openUpdate(u);
  };
  const names = [...new Set([system, name, ...TV_NAMES].filter((n): n is string => !!n))];
  return (
    <>
      <Switch
        uiId="settings.tvauto"
        label="Automatic picture and sound"
        sub="Your TV picks what suits it."
        on={!open}
        set={on => {
          setByHand(!on);
          if (on) save({matchFrameRate: 'auto', surround: 'auto'});
        }}
      />
      {open ? (
        <>
          <Switch uiId="settings.av.fps" label="Match the movie's frame rate" sub="Slow camera moves stay smooth. The screen goes dark for a second first." on={rate} set={on => save({matchFrameRate: on ? 'auto' : 'off'})} />
          <Switch uiId="settings.av.surround" label="Surround sound" sub="Dolby and DTS go to your TV or soundbar as they are." on={surround} set={on => save({surround: on ? 'auto' : 'stereo'})} />
        </>
      ) : null}
      <Choice uiId="settings.tvname" label="Name" sub="Your phone calls this TV by it." options={names.map(n => ({id: n, label: n}))} value={name || ''} set={setTvName} />
      <Group>Aurora</Group>
      <Row uiId="settings.whatsnew" label="What's new" value={newUnseen ? 'New' : null} onPress={() => navigation.push('WhatsNew')} />
      <Row uiId="settings.update" label={`Version ${APP_VERSION}`} sub={update && update !== 'asking' ? `${update.version} is ready.` : null} value={update === 'asking' ? 'Looking' : update ? 'Update' : 'Look for a newer one'} onPress={look} />
      <Row uiId="settings.report" label="Report a problem" onPress={() => openReport()} />
    </>
  );
}

// where the first line stands, level with the first group
const TOP = spacing.pageY + 46 + spacing.md;
const FADE = {start: 28, end: 40};
const PANE = 592;
const styles = StyleSheet.create({
  root: {flex: 1, flexDirection: 'row', justifyContent: 'space-between'},
  side: {width: 300, paddingTop: spacing.pageY, paddingLeft: spacing.contentLeft},
  title: {color: colors.text, fontSize: fontSize.title, lineHeight: 46, fontWeight: '700', letterSpacing: -0.6},
  parts: {marginTop: spacing.md, marginLeft: -13, width: 190, gap: 2},
  part: {flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingHorizontal: 13 - theme.focus.borderWidth, borderRadius: 13},
  partText: {fontSize: 18, lineHeight: 24, fontWeight: '600'},
  dot: {width: 7, height: 7, borderRadius: 4, marginLeft: 8, backgroundColor: colors.accent},
  // (13: what a line's white reaches past its words)
  pane: {width: PANE + spacing.pageX + 13},
  lines: {paddingTop: TOP, paddingLeft: 13, paddingRight: spacing.pageX, gap: 2},
  hint: {color: colors.textFaint, fontSize: 15, lineHeight: 21, marginTop: spacing.lg},
  sample: {height: 136, borderRadius: radius.m, overflow: 'hidden', alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 10, marginBottom: 6, backgroundColor: colors.picture},
  sampleHigh: {justifyContent: 'center', paddingBottom: 0},
});
