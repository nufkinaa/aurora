// Search: the server's one ranked search (/api/search v2 — the same answer and
// the same order the website shows): the title you typed first, library and
// catalogue together, typo-tolerant, episode and cast names included, then a
// "More like …" tail. The TV used to filter the library list itself by
// substring and append the catalogue under it.
//
// Typing on a remote is slow, so the band under the field does the work:
//   an empty field   the profile's recent searches (kept on the server, the
//                    same list as the phone's) over "Popular in this house"
//   while typing     suggestions — a title opens it, a person or a genre
//                    searches for it
// Selecting a result routes to Detail.
//
// VOICE SEARCH (voice.ts, the rules in voiceLogic.ts — the website's mic does
// the same): the Voice button beside the field, or the remote's own search /
// voice key from anywhere (voiceKey.ts). The words stand in the field as they
// are said; the last ones search, as OK on the keyboard would, through the
// server's tidying (/api/search?voice=1: "search for the movie inception" ->
// inception, which then stands in the field). Back while listening stops it.
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {View, Text, TextInput, FlatList, StyleSheet, BackHandler} from 'react-native';
import {NativeStackScreenProps} from '@react-navigation/native-stack';
import Card, {CARD_W} from '../components/Card';
import Chip from '../components/Chip';
import Btn from '../components/Btn';
import NavRail from '../components/NavRail';
import {api, HeroItem, SearchAnswer, SearchSuggestion} from '../api';
import {track} from '../usage';
import {tmLap, tmStart} from '../telemetry'; // [analytics]
import {canNavigate} from '../navLock';
import {warmItem} from '../prefetch';
import {noteFocus, noteOwnFocusMove, pressMovedFocus, railOpen, useFocusFallback, useTVKeys} from '../focus';
import {useRouteShown} from '../useRouteShown';
import {useApp} from '../AppContext';
import {RootStackParamList} from '../navigation';
import theme, {useTvMetrics} from '../theme';
import {createVoice, nativeVoiceDeps, setSearchVoiceKey, voiceAvailability, VoiceController} from '../voice';
import {LANG_NAME, LANG_SELF, otherLang, voiceActive, voiceLangFor, VoiceLang, voiceMessage, VoiceState, VOICE_IDLE} from '../voiceLogic';
import {personNow, setPersonPref} from '../personSync';
import {noResultsText, runSearch, SEARCH_TEXT, SettleNote, shortText} from '../searchFlow';
import {kindSpoken, suggestionKind} from '../searchKind';

const {colors, radius, fontSize, spacing, CLEARANCE} = theme;
const EMPTY: SearchAnswer = {results: [], related: [], relatedLabel: null, pending: false};
// A chip is one line: a long title is cut, the year tells two "Dune"s apart.
const clip = (s: string) => (s.length > 30 ? `${s.slice(0, 29)}…` : s);
const chipLabel = (s: SearchSuggestion) =>
  s.kind === 'person'
    ? `${clip(s.name || '')} · person`
    : s.kind === 'genre'
      ? `${s.name} · genre`
      : `${clip(s.title || '')}${s.year ? ` (${s.year})` : ''}`;

export default function Search({
  navigation,
  route,
}: NativeStackScreenProps<RootStackParamList, 'Search'>) {
  const {width, safeBottom} = useTvMetrics();
  const {profileId} = useApp();
  // How many posters actually fit. The row width used to be hardcoded to six
  // columns (6*150 + 5*16 = 980dp) inside an 864dp content box, so every row
  // ran off the right edge of the screen.
  const cols = Math.max(
    3,
    Math.floor((width - spacing.contentLeft - spacing.pageX + spacing.md) / (CARD_W + spacing.md)),
  );
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<SearchAnswer>(EMPTY);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [recent, setRecent] = useState<string[]>([]);
  // The field's own focus mark. A focused TextInput shows only its caret, and the
  // caret blinks: half the time the screen showed nothing focused at all (Mi TV,
  // 2026-11-10). Only a colour changes, so nothing moves.
  const [fieldFocused, setFieldFocused] = useState(false);
  const [popular, setPopular] = useState<HeroItem[]>([]);
  // searching / done, told apart on screen; once done, what to say about it
  // (searchFlow.ts — the website says the same): a catalogue that could not
  // be reached is said as that, with Try again, never as "No results"
  const [phase, setPhase] = useState<'idle' | 'searching' | 'done'>('idle');
  const [note, setNote] = useState<SettleNote>(null);
  const [busyText, setBusyText] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqId = useRef(0);
  // The input, adapted to the shape useFocusFallback wants: TextInput is not a
  // Focusable, so if the focused result card unmounts (a new result set lands),
  // focus returns to the field rather than nowhere.
  const inputRef = useRef<TextInput>(null);
  const inputFallback = useRef({requestTVFocus: () => inputRef.current?.focus()});
  useFocusFallback(inputFallback);
  // UP OUT OF THE GRID, DETERMINISTICALLY — same platform failure and fix as
  // Browse: the native focus search regularly finds nothing above a top-row
  // card, so UP from the results could never reach what is above them. The
  // band directly above the grid is the chips row when it has chips (as on
  // My List), the field otherwise; UP from the chips is the field.
  const inGrid = useRef(false);
  const gridIdx = useRef(0);
  const inChips = useRef(false);
  const firstChipRef = useRef(null);
  const hasChips = useRef(false);
  useTVKeys(
    useCallback(
      (evt: {eventType: string}) => {
        if (evt.eventType !== 'up') return;
        // Never while the nav rail's panel is up (see Browse's escape) — this
        // one would even summon the IME on top of the open rail.
        if (railOpen()) return;
        // JS hears this UP on its RELEASE; Android already moved focus on the
        // key-down. So the UP that carried focus from the second row INTO the
        // top row (or from the top row into the chips, when the native search
        // did find them) must not also be read as "UP from the top row" (or
        // "UP from the chips") and jump a second band — focus.ts
        // pressMovedFocus. A press that STARTS there moved nothing, and acts.
        if (pressMovedFocus()) return;
        if (inChips.current) {
          inChips.current = false;
          noteOwnFocusMove();
          inputRef.current?.focus();
          return;
        }
        if (!inGrid.current || gridIdx.current >= cols) return;
        inGrid.current = false;
        noteOwnFocusMove();
        const chip = hasChips.current ? (firstChipRef.current as {requestTVFocus?: () => void} | null) : null;
        if (chip?.requestTVFocus) chip.requestTVFocus();
        else inputRef.current?.focus();
      },
      [cols],
    ),
  );
  const onCardFocus = useCallback((item: HeroItem, index: number) => {
    warmItem(item);
    inGrid.current = true;
    inChips.current = false;
    gridIdx.current = index;
  }, []);
  const onChipFocus = useCallback((f: boolean) => {
    if (f) {
      inChips.current = true;
      inGrid.current = false;
    }
  }, []);

  // usage stats: this screen's content is on (routeTiming.ts) — the shelf
  // under the empty field has arrived, or was refused
  const [shown, setShown] = useState(false);
  useRouteShown(shown);
  useEffect(() => {
    let live = true;
    // Everything on this screen was asked AS a profile (recents, the popular
    // shelf, results filtered for a kids profile): none of it outlives it.
    setRecent([]);
    setPopular([]);
    setAnswer(EMPTY);
    setSuggestions([]);
    setQ('');
    setPhase('idle');
    setNote(null);
    setBusyText(null);
    if (profileId) {
      api.recentSearches(profileId).then(r => live && setRecent(r.items || [])).catch(() => {});
      api
        .popular(profileId)
        .then(r => live && setPopular((r.items || []).map(i => ({...i, source: 'downloaded' as const}))))
        .catch(() => {})
        .then(() => live && setShown(true));
    } else {
      setShown(true);
    }
    return () => {
      live = false;
      // A pending debounce (and its request) must die with the screen.
      if (debounce.current) clearTimeout(debounce.current);
      reqId.current++;
    };
  }, [profileId]);

  const remember = useCallback(
    (text: string) => {
      const query = text.trim();
      if (!profileId || query.length < 2) return;
      api.addRecentSearch(profileId, query).then(r => setRecent(r.items || [])).catch(() => {});
    },
    [profileId],
  );

  // `now`: OK on the keyboard, a recent, a person or a genre — no typing pause
  // to wait out, and the catalogue is asked whatever the length.
  // `voice`: `text` is what the microphone heard; the server says what it
  // searched for, and that stands in the field.
  const run = useCallback(
    (text: string, now = false, voice = false) => {
      setQ(text);
      if (debounce.current) clearTimeout(debounce.current);
      const query = text.trim();
      // Invalidate whatever is in flight — a late answer must never repaint
      // the grid for a query that is no longer in the field.
      const mine = ++reqId.current;
      if (!query) {
        setAnswer(EMPTY);
        setSuggestions([]);
        setPhase('idle');
        setNote(null);
        setBusyText(null);
        return;
      }
      setPhase('searching');
      setNote(null);
      setBusyText(SEARCH_TEXT.searching);
      debounce.current = setTimeout(
        async () => {
          const current = () => mine === reqId.current;
          api
            .searchSuggest(query, profileId)
            .then(s => current() && setSuggestions(now ? [] : s.suggestions || []))
            .catch(() => {});
          tmStart('search'); // [analytics] query sent → results shown (the time only; never the text)
          let shown = query;
          let remembered = false;
          // what the server has in memory at once, then the live catalogue and
          // the related row (the first card stays where it is unless something
          // matches better), and ONE retry when the catalogue could not answer
          // — the local cards stay up meanwhile, under "Still searching…"
          const done = await runSearch<SearchAnswer>({
            ask: ({wait, pin}) => api.searchAll(query, {wait, commit: now, voice, pin: pin || undefined, profileId}),
            paint: (r, step) => {
              if (voice && r.q && r.q !== shown) {
                shown = r.q;
                setQ(r.q);
              }
              setAnswer(r);
              // OK pressed and it found something: remembered now, not once
              // the catalogue has had its say (the website does the same)
              if (now && !remembered && r.results.length) {
                remembered = true;
                remember(shown);
              }
              if (step === 'local') {
                tmLap('search_results', 'search', 'library'); // [analytics]
                track('feat', {f: 'search', hits: r.results.filter(i => i.source !== 'stream').length}); // how often, never what (as the site)
              } else tmLap('search_results', 'search', 'catalogue'); // [analytics]
            },
            busy: setBusyText,
            live: current,
            committed: now,
            q: query,
          });
          if (!done || !current()) return;
          if (!done.answer) setAnswer(EMPTY);
          setNote(done.note);
          setPhase('done');
        },
        now ? 0 : 250,
      );
    },
    [profileId, remember],
  );

  const qRef = useRef('');
  qRef.current = q;

  // ---- voice ----
  const [voice, setVoice] = useState<VoiceState>(VOICE_IDLE);
  const [level, setLevel] = useState(0);
  const voiceCtl = useRef<VoiceController | null>(null);
  const beforeVoice = useRef('');
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    const c = createVoice(nativeVoiceDeps(), (s, l) => {
      setVoice(s);
      setLevel(l);
      if (s.phase === 'listening' && s.interim) setQ(s.interim);
      if (s.phase === 'heard') {
        c.done();
        runRef.current(s.text, true, true);
      }
    });
    voiceCtl.current = c;
    return () => {
      c.dispose();
      voiceCtl.current = null;
    };
  }, []);
  // the person's language (on their profile, the same on the website), else the TV's
  const startVoice = useCallback(async (lang?: VoiceLang) => {
    const c = voiceCtl.current;
    if (!c) return;
    if (!voiceActive(c.state())) beforeVoice.current = qRef.current;
    const avail = await voiceAvailability();
    c.start(lang || voiceLangFor(personNow()?.voiceLang, avail?.locale));
  }, []);
  const pressMic = useCallback(() => {
    const c = voiceCtl.current;
    if (c && voiceActive(c.state())) c.stop();
    else startVoice();
  }, [startVoice]);
  const switchLang = useCallback(() => {
    const next = otherLang(voice.lang);
    setPersonPref('voiceLang', next);
    startVoice(next);
  }, [voice.lang, startVoice]);
  const listening = voiceActive(voice);
  // Back while listening stops listening (the screen stays)
  useEffect(() => {
    if (!listening) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      voiceCtl.current?.cancel();
      setQ(beforeVoice.current);
      return true;
    });
    return () => sub.remove();
  }, [listening]);
  // the remote's key starts listening here while this screen is on show
  useEffect(() => {
    const on = () => setSearchVoiceKey(() => startVoice());
    const off = () => setSearchVoiceKey(null);
    on();
    const a = navigation.addListener('focus', on);
    const b = navigation.addListener('blur', () => {
      off();
      voiceCtl.current?.cancel();
    });
    return () => {
      off();
      a();
      b();
    };
  }, [navigation, startVoice]);
  // opened by that key from another screen: listening at once. The wait is
  // cleared only when the screen goes, NOT when the param is: dropping the
  // param re-runs this effect, and its cleanup used to cancel the start —
  // the remote's search key opened Search with the keyboard and never
  // listened (Mi TV pass 2026-10-20).
  const openedByVoice = !!route.params?.voice;
  const voiceOpenWait = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!openedByVoice) return;
    navigation.setParams({voice: undefined});
    if (voiceOpenWait.current) clearTimeout(voiceOpenWait.current);
    voiceOpenWait.current = setTimeout(() => {
      voiceOpenWait.current = null;
      startVoice();
    }, 250);
  }, [openedByVoice, navigation, startVoice]);
  useEffect(
    () => () => {
      if (voiceOpenWait.current) clearTimeout(voiceOpenWait.current);
    },
    [],
  );
  // while words are coming they are the message; the line still says which language
  // opened by the TV's own search with words: searched at once, tidied the way
  // the microphone's words are — on a TV those words are mostly SPOKEN (the
  // Assistant / Google TV search hands them over), so a Hebrew name the index
  // does not know goes through the same Hebrew Wikipedia lookup. Mi TV pass
  // 2026-10-20: "הסנדק" from the TV's search found nothing, from the mic it
  // finds The Godfather.
  const openedWith = route.params?.q;
  useEffect(() => {
    if (openedWith == null) return;
    navigation.setParams({q: undefined});
    if (openedWith) runRef.current(openedWith, true, true);
  }, [openedWith, navigation]);
  const voiceText = voiceMessage(voice, 'tv') || (voiceActive(voice) ? `Listening in ${LANG_NAME[voice.lang]}` : '');
  const showVoice = listening || voice.phase === 'error';
  const showLang = listening || voice.error === 'language' || voice.error === 'no-match' || voice.error === 'no-speech';
  const openDetail = useCallback(
    (item: HeroItem) => {
      if (!canNavigate(navigation)) return;
      // opening a result is what makes a search worth remembering
      if (qRef.current.trim()) remember(qRef.current);
      navigation.push('Detail', {item});
    },
    [navigation, remember],
  );
  const pickSuggestion = useCallback(
    (s: SearchSuggestion) => {
      if (s.kind === 'person' || s.kind === 'genre') return run(s.name || '', true);
      openDetail({
        id: s.id || '',
        imdbId: s.imdbId,
        type: s.type,
        title: s.title || '',
        year: s.year || undefined,
        cover: s.cover,
        poster: s.cover,
        inLibrary: s.inLibrary && s.id ? s.id : null,
        source: s.inLibrary ? 'downloaded' : 'stream',
      });
    },
    [run, openDetail],
  );
  const clearRecent = useCallback(() => {
    setRecent([]);
    if (profileId) api.removeRecentSearch(profileId).catch(() => {});
    inChips.current = false;
    inputRef.current?.focus();
  }, [profileId]);

  const query = q.trim();
  const data = query ? answer.results : popular;
  // Film or series on every result (a search mixes the two; the website's
  // search cards wear the same tag) — not on "Popular in this house".
  const kinds = !!query;
  const renderCard = useCallback(
    ({item, index}: {item: HeroItem; index: number}) => (
      <Card
        item={item}
        index={index}
        onPress={openDetail}
        onFocus={onCardFocus}
        edgeLeft={index % cols === 0}
        showKind={kinds}
      />
    ),
    [openDetail, cols, onCardFocus, kinds],
  );
  // The related tail: its heading, then the grid goes on. In the footer (a
  // divider cannot sit inside a multi-column list) — eighteen cards at most.
  const related = query ? answer.related : [];
  const footer = useMemo(() => {
    if (!related.length) return null;
    const first = answer.results.length ? cols : 0; // never mistaken for the grid's top row
    const rows: HeroItem[][] = [];
    for (let i = 0; i < related.length; i += cols) rows.push(related.slice(i, i + cols));
    return (
      <View>
        <Text style={styles.heading}>{answer.relatedLabel}</Text>
        {rows.map((row, r) => (
          <View key={r} style={styles.rowGap}>
            {row.map((item, c) => (
              <Card
                key={`${item.id || item.imdbId}-${c}`}
                item={item}
                index={first + r * cols + c}
                onPress={openDetail}
                onFocus={onCardFocus}
                edgeLeft={c === 0}
                showKind
              />
            ))}
          </View>
        ))}
      </View>
    );
  }, [related, answer.results.length, answer.relatedLabel, cols, openDetail, onCardFocus]);

  // The band under the field.
  const chips = query ? suggestions.slice(0, 6) : [];
  const recents = query ? [] : recent.slice(0, 6);
  hasChips.current = chips.length > 0 || recents.length > 0;
  // (not while the words are still being said: they are not a search yet)
  const settled = !!query && !listening && phase === 'done';
  const nothing = settled && !answer.results.length && !related.length && (note === 'none' || note === 'short');
  const failNote = settled && (note === 'offline' || note === 'unreachable' || note === 'partial') ? note : null;
  // the busy line: always while nothing is on screen yet; over cards only
  // once the catalogue takes long ("Still searching…") — a line that came and
  // went on every keystroke would push the grid up and down under the focus
  const busyLine = query && phase === 'searching' && busyText && (!answer.results.length || busyText === SEARCH_TEXT.still) ? busyText : null;
  const retry = () => run(qRef.current, true);

  return (
    <View style={styles.root}>
      <NavRail active="search" />
      <View style={styles.body}>
      <View style={styles.fieldRow}>
      <TextInput
        ref={inputRef}
        style={[styles.input, fieldFocused && styles.inputFocused, listening && styles.inputInterim]}
        value={q}
        onChangeText={t => {
          // typing takes over from the microphone
          if (voiceActive(voiceCtl.current?.state())) voiceCtl.current?.cancel();
          run(t);
        }}
        onSubmitEditing={() => run(qRef.current, true)}
        returnKeyType="search"
        // (opened by the remote's voice key: the microphone, not the keyboard)
        autoFocus={!openedByVoice}
        // The input is not a Focusable, so it never wrote to focus.ts — the rail
        // was still reading whatever the LAST screen's element reported, and
        // when that said "left edge", pressing LEFT to move the text caret
        // opened the nav rail over the keyboard. While the field has focus,
        // LEFT belongs to the field.
        onFocus={() => {
          inGrid.current = false;
          inChips.current = false;
          noteFocus(null, false);
          setFieldFocused(true);
        }}
        onBlur={() => setFieldFocused(false)}
        placeholder="Search movies & shows…"
        placeholderTextColor={colors.textFaint}
      />
      <Btn
        uiId="search.voice"
        icon="mic"
        label={listening ? 'Stop' : 'Voice'}
        hasTVPreferredFocus={openedByVoice}
        onFocusChange={f => {
          if (f) {
            inGrid.current = false;
            inChips.current = false;
          }
        }}
        onPress={pressMic}
      />
      </View>
      {showVoice ? (
        <View style={styles.voice}>
          <View
            style={[
              styles.voiceDot,
              voice.phase === 'error' ? styles.voiceDotError : {opacity: 0.45 + 0.55 * level, transform: [{scale: 1 + 0.5 * level}]},
            ]}
          />
          {voiceText ? <Text style={[styles.voiceText, voice.phase === 'error' && styles.voiceTextError]}>{voiceText}</Text> : null}
          {showLang ? (
            <Chip
              uiId="search.voice.lang"
              small
              label={LANG_SELF[otherLang(voice.lang)]}
              onFocusChange={onChipFocus}
              onPress={switchLang}
            />
          ) : null}
        </View>
      ) : null}
      {chips.length > 0 ? (
        <View style={styles.chips}>
          {chips.map((s, at) => {
            // a title says film or series: the card tags' glyph in their hue
            const kind = suggestionKind(s);
            return (
              <Chip
                uiId="search.suggestion.pick"
                key={`${s.kind}-${s.id || s.imdbId || s.name}`}
                ref={at === 0 ? firstChipRef : undefined}
                small
                label={chipLabel(s)}
                icon={kind || undefined}
                iconColor={kind === 'series' ? colors.kindSeries : kind === 'film' ? colors.kindFilm : undefined}
                accessibilityLabel={kind ? kindSpoken(chipLabel(s), kind) : undefined}
                edgeLeft={at === 0}
                onFocusChange={onChipFocus}
                onPress={() => pickSuggestion(s)}
              />
            );
          })}
        </View>
      ) : null}
      {recents.length > 0 ? (
        <View style={styles.chips}>
          <Text style={styles.bandLabel}>Recent</Text>
          {recents.map((r, at) => (
            <Chip
              uiId="search.recent.pick"
              key={r}
              ref={at === 0 ? firstChipRef : undefined}
              small
              label={clip(r)}
              edgeLeft={at === 0}
              onFocusChange={onChipFocus}
              onPress={() => run(r, true)}
            />
          ))}
          <Chip small bare label="Clear" onFocusChange={onChipFocus} onPress={clearRecent} />
        </View>
      ) : null}
      {busyLine ? <Text style={styles.empty}>{busyLine}</Text> : null}
      {failNote ? (
        <View style={styles.failRow}>
          <Text style={[styles.empty, styles.failText]}>
            {failNote === 'offline' ? SEARCH_TEXT.offline : failNote === 'partial' && answer.results.length ? SEARCH_TEXT.partial : SEARCH_TEXT.unreachable}
          </Text>
          <Btn uiId="search.retry" small icon="refresh" label={SEARCH_TEXT.retry} onPress={retry} />
        </View>
      ) : null}
      {nothing ? <Text style={styles.empty}>{note === 'short' ? shortText(query) : noResultsText(query)}</Text> : null}
      {!query && popular.length > 0 ? <Text style={[styles.heading, styles.headingOverGrid]}>Popular in this house</Text> : null}
      <View style={styles.gridBleed}>
      <FlatList
        data={data}
        style={styles.listFill}
        numColumns={cols}
        key={`cols-${cols}`}
        keyExtractor={(it, i) => `${it.id || it.imdbId}-${i}`}
        columnWrapperStyle={styles.rowGap}
        contentContainerStyle={[styles.grid, {paddingBottom: CLEARANCE.below + safeBottom}]}
        initialNumToRender={12}
        maxToRenderPerBatch={12}
        windowSize={5}
        renderItem={renderCard}
        ListFooterComponent={footer}
      />
      </View>
      </View>
    </View>
  );
}

// room beside the grid for a focused poster's scale and ring
const SIDE_ROOM = 24;

const styles = StyleSheet.create({
  // No backgroundColor: android:windowBackground is already this colour, and
  // painting it again cost a second full-screen fill on every frame.
  // Padding lives on `body`, not root: the header has to span the full width
  // like the site's does, so it cannot sit inside the page gutter.
  root: {flex: 1},
  body: {
    flex: 1,
    paddingLeft: spacing.contentLeft,
    paddingRight: spacing.pageX,
    paddingTop: 27,
  },
  // the field and the Voice button beside it
  fieldRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginBottom: spacing.lg},
  input: {
    flex: 1,
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.m,
    color: colors.text,
    fontSize: fontSize.row,
    paddingVertical: 16,
    paddingHorizontal: 22,
  },
  // the words heard so far, while the microphone is still listening
  // The field's focus look is the app's ring: 3dp white (it was a 1dp outline,
  // the thinnest focus cue in the app, on the widest control). 2dp less padding
  // on each side keeps the text and the box where they were.
  inputFocused: {borderColor: colors.focusRing, borderWidth: 3, paddingVertical: 14, paddingHorizontal: 20, backgroundColor: 'rgba(255,255,255,0.09)'},
  inputInterim: {color: colors.textDim, borderColor: colors.accent},
  // voice search: a dot that moves with the voice, what is happening, the other language
  voice: {flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: -spacing.sm, marginBottom: spacing.md},
  voiceDot: {width: 12, height: 12, borderRadius: 6, backgroundColor: colors.accent},
  voiceDotError: {backgroundColor: '#ff7a7a'},
  voiceText: {color: colors.textDim, fontSize: fontSize.body, fontWeight: '600', flexShrink: 1},
  voiceTextError: {color: colors.text},

  // suggestions / recent searches: one wrapped band of small pills
  chips: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: spacing.md, zIndex: 10},
  bandLabel: {color: colors.textFaint, fontSize: fontSize.small, fontWeight: '700', marginRight: 4},
  // a row heading, as the site's `.row-title` over the related tail and the popular shelf
  heading: {color: colors.text, fontSize: fontSize.row, fontWeight: '800', marginTop: spacing.sm, marginBottom: spacing.md},
  // Over the grid the list's own top padding (CLEARANCE.above, the room for a focused
  // card's scale) already stands between them: the heading sat 40dp over its posters
  // where every Home shelf has 15 (Mi TV, 2026-11-10). This hands back the difference.
  headingOverGrid: {marginBottom: 15 - CLEARANCE.above},
  empty: {color: colors.textDim, fontSize: fontSize.body, marginBottom: spacing.md},
  // a failure and its Try again, on one line
  failRow: {flexDirection: 'row', alignItems: 'center', marginBottom: spacing.md},
  failText: {marginBottom: 0, marginRight: spacing.md, flexShrink: 1},
  // Vertical FlatLists need flex here: on TV the list is wrapped in a focus
  // guide that mirrors this style (see the virtualized-lists patch); without
  // it the list sizes to its content and overflows the screen instead of
  // scrolling inside it.
  listFill: {flex: 1},
  // paddingTop leaves room for the focus scale on the top row (see Browse).
  // safeBottom belongs HERE (scrolled content), not on the list's own style —
  // there it shrank the viewport instead of extending the content, twice (the
  // focus-guide wrapper mirrors the list style; see the virtualized-lists patch).
  grid: {paddingTop: CLEARANCE.above, paddingBottom: CLEARANCE.below, paddingHorizontal: SIDE_ROOM, gap: spacing.md},
  // …and the same room at the sides: a list cuts off what reaches past its
  // edges, so the first column's focused poster lost its left edge and its
  // ring (Mi TV, elia 2026-12-09). The list reaches SIDE_ROOM past the page
  // gutter on both sides and pads it back, so the posters stand where they did.
  // (On a plain View: the list's focus-guide wrapper copies the list's own
  // style, so a margin there was applied twice and moved the posters left.)
  gridBleed: {flex: 1, marginHorizontal: -SIDE_ROOM},
  rowGap: {flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md},
});
