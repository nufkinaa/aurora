// What is held in memory for ONE PROFILE is emptied when the profile is left
// (src/profileScope.ts) — and nothing new can be added without saying whose
// it is.
//
// The second half is this file's table. Every variable a module of the app
// keeps at module scope and can change (a `let`, a Map, a Set, an array or an
// object that starts empty) is listed below as one of:
//   PROFILE  it holds something that belongs to the active profile — its
//            module must register a function that drops it
//            (registerProfileCache), which every profile change then runs;
//   DEVICE   it belongs to the box or to the run (a timer, the socket, a
//            picture cache keyed by address…), with the reason.
// A variable that is in the source and not in the table FAILS the test: the
// request cache was keyed by path alone and outlived a profile switch for a
// year because nobody had to ask "whose is this?" when adding it (audit X7).
// (node's own modules, without @types/node)
declare const __dirname: string;
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '../../src');

// file (relative to src/) → the variables in it that belong to the profile
const PROFILE: Record<string, string[]> = {
  // whose suggestions have shown their trailer
  'components/HeroTrailer.tsx': ['had'],
  'api.ts': ['homeKept', 'libraryKept', 'answers', 'homeFlight', 'memoStore', 'lastState', 'stateFlight'],
  'artPrefetch.ts': ['wants', 'queue', 'timer'],
  'homeSnapshot.ts': ['primed', 'owed', 'due', 'onBox'],
  'playedHere.ts': ['played'],
  'homeScreen.ts': ['lastNext', 'lastChannel', 'lastConfig', 'lastRows', 'lastProfile', 'lastJobs', 'personNotices'],
  // whose pings this TV hears, and the newest recommendation it has shown them
  'householdLive.ts': ['profile', 'newest', 'asking', 'another', 'lovedWaits'],
  'overlay.ts': ['current'],
  'navSection.ts': ['cache', 'cacheAt', 'loading'],
  'party.ts': ['pending', 'asks', 'back', 'pressed', 'unsaid', 'unasked'],
  'personSync.ts': ['active', 'asking', 'entering'],
  // the tab the phone's bottom bar is on goes back to Home for the next profile
  'phone/tabs.ts': ['current'],
  // the profile's TVs, as the remote sees them
  'phone/remote/controller.ts': ['devices', 'household', 'watchId'],
  // this device's wishes for the profile, which profile they are read for, and
  // the read in flight (an answer for the last profile is dropped: `gen`)
  // what is said about the copies: the ones asked for together, the last that landed, the offer to come
  'phone/offline/news.ts': ['batches', 'last', 'offer'],
  'phone/offline/wishes.ts': ['wishes', 'subs', 'armed', 'gen', 'busy', 'syncing'],
  // the day picked on the month: Back from a title lands on it, the next profile starts fresh
  'phone/screens/Calendar.tsx': ['lastPick'],
  // what this person watched, and how much of it: the page You
  'phone/screens/You.tsx': ['last'],
  'phone/settings/server.ts': ['known'],
  'prefetch.ts': ['profileId', 'idleTimer', 'idleRest', 'warmedSections', 'dwell', 'onCard', 'changed', 'resting'],
  'pageAhead.ts': ['old'],
  'realtime.ts': ['identity', 'lastActivity', 'lastLibraryMsg'],
  // this TV as the profile's target (device_leave when the profile is left)
  'remote/target.ts': ['session'],
  'screens/Calendar.tsx': ['lastPick', 'kept'],
  // (telemetry's unsent books — errors, timings, control counts — are objects
  // this table's pattern does not see; usage.ts sends or empties them when the profile is left)
  'telemetry.ts': ['off'],
  // the last request timings (the steps themselves are a Trail object: emptied by the same registration)
  'trail.ts': ['reqs'],
  'trailers.ts': ['resolved', 'prepared'],
  'useBrowse.ts': ['kept', 'turnOf'],
  'useChoice.ts': ['last'],
  'useGroup.ts': ['mine'],
  'myList.ts': ['pressed'],
  'useMyList.ts': ['kept', 'view', 'lost', 'turnOf'],
  'useSearch.ts': ['askable', 'answers'],
  'usage.ts': ['queue', 'profile', 'errors', 'profileAllows', 'left'],
};

// file → variable → why it is NOT a profile's
const DEVICE: Record<string, Record<string, string>> = {
  'led.ts': {led: 'which suggestion led Home last, by profile and only ever read for that one (it is kept on the box besides)'},
  'useMyList.ts': {pages: 'those that show it now', looked: 'how many of them somebody looks at', readAs: 'which count of the changes was read, and when', presses: 'counts them', changes: 'counts those of the list'},
  'pageAhead.ts': {made: 'counts the pages made ahead, for their keys'},
  'character.tsx': {byId: "a constant (Aurora's own faces, by their emoji)", pictures: "the app's own pictures of them"},
  'glyph.ts': {sizes: 'a style per size of icon'},
  'subStyle.ts': {looks: 'an object per look the subtitles can have'},
  'phone/ui/Icon.tsx': {arts: 'the icons, as the native view reads them'},
  'components/Trailer.tsx': {came: 'about the line: how fast the last trailer came'},
  'components/HeroTrailer.tsx': {late: 'about the line: how many trailers were not there in time', row: 'how many played while nobody touched the remote'},
  // children mode (2026-11-11)
  'choose.ts': {SKIP: 'a constant (the rows Help me choose leaves out)'},
  'listOrder.ts': {collator: 'a cache: how this device sorts titles'},
  'childMode.ts': {listeners: 'listeners (AppRoot: the account went into or out of children mode)'},
  'when.ts': {hourCycle: 'how this device writes the time (12 or 24 hours)', clock: 'a cache: how this device says the time'},
  'phone/ui/Bone.tsx': {shown: 'how many waiting shapes are on the screen', loop: 'the one breath they all share'},
  'phone/ui/foot.ts': {standing: 'what stands above the dock on this phone', subs: 'listeners'},
  'phone/ui/Hero.tsx': {drawn: 'where the ink is in a drawn name, by its picture address'},
  'phone/touch.ts': {on: 'the finger that is down now'},
  'phone/tabs.ts': {subs: 'listeners (the tab bar, the tab host)', soon: 'listeners (the tab host)', reselect: 'listeners (a tab scrolls to its top)'},
  'phone/offline/store.ts': {
    items: 'the copies saved on this phone — each tagged with its profile, and a profile is shown only its own',
    subs: 'listeners',
    child: 'the lock Children mode leaves on this phone (storage.ts): what is shown is filtered by it',
    prefs: 'this phone’s saving choices (quality, Wi-Fi only, where, keep the next episode ready)',
    ticker: 'a timer (DownloadManager progress)',
    hevc: 'what this phone decodes',
    free: 'this phone’s free space',
    playedChain: 'one write at a time to the queue of offline watch time (each entry is tagged with its profile)',
    flushingPlayed: 'a flag: the queue is being sent',
    driving: 'the saves this run is taking forward (each keyed by its profile and title)',
    removing: 'copies the person removed, held 6 s for Undo (each keyed by its profile and title)',
    prefSubs: 'listeners',
    newsSubs: 'listeners',
    landing: 'copies whose last small files are on their way (each keyed by its profile and title)',
    line: 'one after another: each knows its profile',
    languages: "the app's one handler (reads the profile's own languages when asked)",
    carrying: 'a flag: a carry-on pass is running',
  },
  'phone/offline/news.ts': {rested: 'when "No connection" was last said', delivered: 'when "Connected again" was last said'},
  'phone/offline/pages.ts': {
    marks: 'which pages are kept, each filed by its profile and only ever read for that one',
    marksRead: 'the read of them from storage',
    subs: 'listeners',
    tried: 'when a page that lacks something is asked for again, filed by its profile too',
    timer: 'when the next look is',
    running: 'the look that is running (it stops when another profile is in)',
    more: 'a flag: look once more',
  },
  'phone/offline/standing.ts': {page: 'the page open before anybody is in, with whose it is: only ever given to that one'},
  'phone/offline/reach.ts': {
    away: 'whether Aurora is in reach',
    since: 'when it last was',
    timer: 'a timer (the look at the line)',
    subs: 'listeners',
    here: "the app's one handler (store.ts: is this title on this phone)",
    pages: 'how many pages on show say themselves that there is no connection',
  },
  'phone/offline/smartNext.ts': {checking: 'a flag: a look is running (it reads the active profile when it runs)'},
  'phone/navigation.tsx': {lastPlayKey: 'the player screen last looked at (a route key, once per screen)'},
  'phone/player/held.ts': {now: 'how the phone is held while this film is on; gone when the player is left'},
  'phone/remote/controller.ts': {
    remoteId: 'this phone, as a remote (the same for every profile on it)',
    heard: 'a flag: the server has answered since the socket opened',
    seq: 'a counter for command ids',
    waiting: 'commands in flight, by id',
    listSubs: 'listeners',
    stateSubs: 'listeners',
  },
  'phone/update/store.ts': {
    state: 'the update sheet (the phone app’s own build — the device’s, not a profile’s)',
    subs: 'listeners (the update sheet)',
    started: 'the start-up check ran once this run',
    waitingForSettings: 'waiting for the person back from Android’s install setting',
    lastCheckAt: 'when the server was last asked for a newer build (the phone’s)',
    watching: 'the return-to-the-app listener is on (once per run)',
    dlId: 'the update’s DownloadManager id (the phone’s own build)',
    dlFile: 'the update’s file on the phone',
    timer: 'the update download’s progress poll',
    retried: 'a damaged update was fetched again once',
  },
  'phone/links.ts': {
    pending: 'a link that arrived before the screens were up (the wall, sign-in): opened in whichever profile is entered next — the person tapped it on this phone',
    mounted: 'the screens have been up once this run',
    deliver: 'the mounted navigator’s handler',
    initialAsked: 'the link the app was started with was asked for (once per run)',
    authPending: "Google's answer that came back before a sign-in screen listened (a cold start); it signs a person in, it belongs to no profile",
    authPendingAt: 'when that answer arrived',
    authListener: 'the sign-in screen that is up (one at a time)',
    authRecent: 'the sign-in links that just arrived (the same one again within two minutes is a repeat delivery)',
  },
  'phone/auth/state.ts': {setupFor: 'which profile a sign-in just said has no password yet (keyed by that profile id; read by the set-a-password screen)', nextFace: 'the face pressed in You, for the wall that opens (taken once)'},
  'phone/settings/Account.tsx': {known: 'what this server is: whether it can connect Google, whether more than one person is here'},
  'passRules.ts': {COMMON: 'a constant (the common passwords the strength hint calls weak)'},
  // "What do we watch tonight?": this box as a session member (person + device); a session itself lives on the server
  'groupPickApi.ts': {deviceId: 'this box, as a member of a group-pick session (person + device)'},
  'party.ts': {deviceId: 'this TV, as a party member (person + device)', clockOffset: "the server's clock as this box sees it", samples: 'the clock pings behind it', rejoining: 'a rejoin in flight (the party itself is the profile’s and is left with it)'},
  'api.ts': {
    audienceCb: "the app's one handler (AppRoot: children mode followed when an answer's audience changes)",
    lockedOutCb: "the app's one handler (AppRoot: this device's profile is shut to it)",
    shut: 'the profile the server shut to this device; forgotten with the token it was refused to',
    refused: 'places a shut profile refused, keyed by that profile and sent only as it',
    baseUrl: 'which server',
    token: 'a credential: App.tsx sets and clears it around every profile change',
    session: 'a credential: App.tsx sets and clears it',
    activeProfile: 'the profile itself: App.tsx sets and clears it',
    authMode: 'what the server said about itself',
    homeAfter: 'by the read of Home that is on its way, which is the profile’s',
    signinRequiredCb: "the app's one handler",
    signinFiredAt: 'a debounce stamp',
    resetRequiredCb: "the app's one handler",
    resetFiredAt: 'a debounce stamp',
    pinged: 'what each server address said about itself',
    serverArtHosts: 'what the server said about itself',
    PROXY_ART_HOSTS: 'a fixed list',
    heldMarks: 'play marks held through an outage: the box’s playback diagnostics (the server files them by title and address, never by profile)',
    flushingMarks: 'the same (a send in progress)',
    audiences: 'whom each profile’s answers are filtered for, keyed by that profile and only ever read for it (Home’s snapshot check)',
    historyWrites: 'writes in flight to the server (a Home read waits for them; each is gone once answered, whoever’s it was)',
    historyGen: 'a count of this box’s writes to the watch history (only ever compared with itself: "anything written since?")',
    stateNews: 'the same of the news that something was watched elsewhere',
    unsaved: 'the newest progress save per profile|title the server has not taken yet (sent only while its own profile is in; gone once it is answered)',
  },
  'homeSnapshot.ts': {
    marked: 'which launch marks this run has logged',
  },
  'householdLive.ts': {changeFns: 'listeners (Home and the Show all page re-read)'},
  'householdRecs.ts': {tailed: 'the household row with its Show all tile, keyed weakly by the row’s own items array (it goes with the array)'},
  'rowWindow.ts': {
    heldCache: 'fixed margin objects per run length (a held key), the same for everyone',
  },
  'artPrefetch.ts': {
    native: 'the native module',
    flying: 'a count of requests in flight',
    asked: 'pictures waiting or in flight, by address — a picture is the box’s',
    bytes: 'which of those are only fetched, not decoded',
    batch: 'a log counter',
    askedAt: 'a debounce stamp',
  },
  'blur.ts': {
    map: 'placeholders keyed by picture address; the server gates the pictures themselves',
    drawn: 'which pictures this run has drawn, by address',
  },
  'components/Focusable.tsx': {shadows: 'the few shadows there are, read once'},
  'components/NavRail.tsx': {railLinks: 'an id counter (the native rail’s link)'},
  'holdHint.ts': {known: 'whether this TV has said that a card can be held (AsyncStorage)', done: 'the same, once known', withdraw: 'how to take back the words that wait'},
  'components/HomeHero.tsx': {logos: 'the titles’ drawn names and their sizes, the same for everyone'},
  'screens/Detail.tsx': {columnLinks: 'an id counter (the native column’s link)'},
  'screens/Home.tsx': {columnLinks: 'an id counter (the native column’s link)', NO_ROWS: 'an empty list'},
  'errors.ts': {ring: 'the last errors of this run, for a report', playing: 'set and cleared by the player while it is mounted'},
  'detailLogic.ts': {names: "a library list's names, letters only; kept for as long as that list is"},
  'focus.ts': {
    held: 'focus engine',
    coming: 'focus engine',
    heldEdgeLeft: 'focus engine',
    heldEdgeRight: 'focus engine',
    lastFocusMoveAt: 'focus engine',
    seq: 'focus engine',
    pressMoveSeq: 'focus engine',
    keySeq: 'focus engine',
    prevKeySeq: 'focus engine',
    lastKeyEvt: 'focus engine',
    ownMoveUntil: 'focus engine',
    fallbacks: 'focus engine (mounted fallbacks)',
    checking: 'focus engine',
    railOpenCount: 'the rail',
    under: 'the rail',
    shut: 'the rail',
    railOpener: 'the rail',
    traps: 'focus engine',
    goesDown: 'key timing',
    wentDown: 'key timing',
    spent: 'key timing',
  },
  'homeScreen.ts': {noticesOn: 'this TV’s notifications: the box’s switch and the active person’s together', deviceNotices: 'a device-level setting (this TV’s notifications)', appRun: 'the runs of the app root (a new Activity), for the launch link'},
  'navLock.ts': {lastNav: 'a debounce stamp'},
  'navSection.ts': {newSeen: 'which release this TV has seen', newSubs: 'listeners', meSubs: 'listeners (who shows a profile record: told when it changes)'},
  'myList.ts': {changedFns: 'listeners'},
  'overlay.ts': {subs: 'listeners'},
  'playback/parts/source.ts': {tunedBuffers: 'buffer settings by the server’s tuning — one object per setting, the same for everybody'},
  'playback/parts/together.ts': {syncs: 'one entry for each open player, gone with it'},
  'playback/subDelay.ts': {chain: 'the queue of writes to this box’s subtitle delays (per title and track, not per person)'},
  'playback/way.ts': {whole: 'files that did not begin in pieces (the files’, not a person’s)'},
  'playback/tuning.ts': {current: 'what the server said about how a film starts (the admin’s, not a person’s)', asked: 'a debounce stamp'},
  'perfTier.ts': {
    judged: 'whether this box has been judged in this run',
    lite: 'what this box can do',
    measuring: 'frame monitor',
    named: 'the screen whose frames are counted',
    lowRamWhy: 'what this box can do',
    perfSent: 'frame monitor',
    perfTimer: 'frame monitor',
    homeWatch: 'frame monitor',
    homeJudged: 'frame monitor',
    pending: 'frame monitor',
    started: 'frame monitor',
  },
  'personSync.ts': {
    offered: 'keyed by profile id: what was already offered to each profile this run',
    subs: 'listeners',
    onProfileRead: 'a callback set once by SessionWiring',
  },
  'profileScope.ts': {clearers: 'the registry itself'},
  'routeTiming.ts': {cur: 'the visit being timed (a usage event; the queue it goes to is the profile’s)', early: 'the same', opened: 'route keys: which screens were opened this run'},
  'realtime.ts': {
    beatTimer: 'the socket’s heartbeat timer',
    answerTimer: 'the socket’s heartbeat timer',
    beatsAsked: 'the socket’s heartbeat count',
    beatsAnswered: 'the socket’s heartbeat count',
    serverBeats: 'what the server said in its welcome',
    saidAt: 'when this box last said a word on the socket',
    missed: 'the socket was away for longer than a blink',
    heardAt: 'when the server last said a word: disconnect() clears it',
    listeners: 'listeners',
    ws: 'the socket: SessionWiring disconnects it when the profile is left',
    wanted: 'the socket',
    halted: 'the socket',
    delay: 'the socket',
    timer: 'the socket',
    waitMs: 'the socket (how long until its next try)',
    restartWaitMs: 'the socket (a restart the server announced)',
    restartTries: 'the socket (a restart the server announced)',
    homeOnScreen: 'which screen is looked at: Home sets and clears it',
    holds: 'what holds a library refresh back (a mounted player, the app in the background)',
    newsNow: 'listeners (a mounted player’s next-episode ask)',
    openFns: 'listeners (the phone remote’s target, which re-announces on every open)',
  },
  'remote/handler.ts': {TRANSPORT: 'a fixed list'},
  'remote/identity.ts': {
    device: 'this TV’s id and name for the phone remote — the box’s, whoever watches',
    loading: 'the same, being read',
    nameFns: 'listeners',
  },
  'remote/player.ts': {players: 'the mounted players (they unmount with the profile’s navigator)', changeFns: 'listeners'},
  'remote/clock.ts': {offset: 'the server’s clock against this box’s — nobody’s profile', asked: 'who waits for its answer'},
  'remote/handoff.ts': {pending: 'a title sent to this TV on its profile wall, waiting for the profile that sent it: it must outlive the profile change (that is what it is for); only that profile takes it, any other drops it', opening: 'whose door the wall is opening right now: the wall’s, before anybody is in'},
  'remote/wall.ts': {wall: 'this TV as a target while it is on its profile wall — nobody is signed in to it'},
  'settle.ts': {waiting: 'the at-rest clock', moveFns: 'the at-rest clock', lastMove: 'the at-rest clock', timer: 'the at-rest clock', timerDue: 'the at-rest clock'},
  'startRead.ts': {first: 'what the storage said before the app was taken in: the first start has it, once'},
  'storage.ts': {
    lockSubs: 'listeners',
    person: 'the active person’s settings: personSync.ts owns it and clears it (its own registration)',
    personReady: 'the same',
  },
  'toast.ts': {list: 'toasts on screen', nextId: 'an id counter', subs: 'listeners'},
  // what this box can play (TV round 2026-10-19): the box's, never a person's
  'av.ts': {
    capsId: 'the id of this box’s capability report',
    multichannel: 'whether this box’s sound output takes more than two channels (the box’s own hardware)',
    dolby: 'whether it takes Dolby Digital as it is (the box’s own hardware)',
    said: 'what this box last said it can play (its own hardware)',
    hung: 'the sound formats its output stood still with (the box’s own hardware)',
    box: 'what it answered last, as it answered (its own hardware)',
    looking: 'the box is being asked again right now',
    missed: 'its screen or sound changed once more meanwhile',
    blinks: 'until when a change is our own change of the screen’s rate',
    ownAgain: 'when this screen is back in its own mode after a film',
    through: 'whether Dolby and DTS go out as they are: each player sets it for its person as it opens',
    watching: 'the screen and the sound output are watched (once per launch)',
    line: 'the line this box last measured (its network, not a person’s)',
    noMode: 'the film rates its screen has no mode for (the box’s own hardware)',
    reportedFor: 'the server the report went to this run',
    reporting: 'the report on its way',
    lastPost: 'how to send the report again (after a lie)',
  },
  'trailers.ts': {failed: 'what failed on this network', turnedAway: 'YouTube turned this address away'},
  'voice.ts': {
    REFUSED: 'a constant table (Android error codes)',
    emitter: "the native module's event emitter",
    onSearchKey: 'which screen hears the remote key: Search sets and clears it',
    availCache: "what this TV can hear with (the box's recognisers)",
  },
  'update.ts': {
    coming: 'the app update',
    quietPath: 'the app update',
    quietFor: 'the app update',
    quietFetching: 'the app update',
    readyInfo: 'the app update',
    readyHandler: 'the app update',
    aheadFor: 'the app update',
  },
  'useUpdateOffer.ts': {
    lastOffer: 'the app update: when this TV was last asked',
    askedFor: 'the app update: the version whose restart was asked for',
  },
  'telemetry.ts': {
    iid: 'this install’s id (one per box, never per person)',
    ready: 'the install id has been read',
    start: 'what the wall and the sign-in are called',
    screen: 'which screen is on show',
    lastInput: 'the idle gate: when the remote was last used',
    firstBatch: 'this run’s first batch',
    poke: 'usage.ts’ callback, set once',
    version: 'this build',
    playAt: 'a play is starting (the idle gate)',
    inPlayer: 'the player is on',
    busy: 'what is on the console now is told already',
    beatAt: 'the freeze heartbeat',
    day: 'the day the box’s kinds of error are counted for',
    active: 'the app is in front',
    activeSince: 'the app is in front',
    leftAt: 'when the app last left the screen',
    runState: 'how the last run ended',
    navAt: 'when the screen on show was asked for',
    navOnce: 'which timings this screen has given',
    lastPath: 'how the current play is delivered',
    gateAt: 'a profile was just picked (one timing)',
    homeSeen: 'Home was usable once this run',
    titleDim: 'library or catalogue, for the title page on show',
    frozeAt: 'the picture stands still',
    seekAt: 'a seek in flight',
    seekTo: 'a seek in flight',
  },
  'usage.ts': {timer: 'the flush timer', facts: 'what this box is'},
  // the rules' fixed lists
  'trailCore.ts': {MERGEABLE: 'a fixed list', TV_KEYS: 'a fixed list', GUARDS: 'a fixed list'},
};

// A module-scope declaration that can hold state: `let x`, or a const that is
// a Map / Set / WeakMap, or an array or object that starts empty.
const DECL = /^(?:export )?(?:let (\w+)|const (\w+)(?:: [^=\n]+)? = (?:new (?:Map|Set|WeakMap)[<(]|\[\];?\s*(?:\/\/.*)?$|\{\};?\s*(?:\/\/.*)?$))/gm;

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, {withFileTypes: true}).flatMap((e: {name: string; isDirectory: () => boolean}) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'assets' ? [] : walk(p);
    return /\.tsx?$/.test(e.name) ? [p] : [];
  });

const found: Record<string, string[]> = {};
for (const file of walk(SRC)) {
  const rel = path.relative(SRC, file).replace(/\\/g, '/');
  const text: string = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const names: string[] = [];
  for (const m of text.matchAll(DECL)) names.push(m[1] || m[2]);
  if (names.length) found[rel] = names;
}

test('every module-scope variable is listed as a profile’s or the box’s', () => {
  const unlisted: string[] = [];
  for (const [file, names] of Object.entries(found)) {
    for (const n of names) {
      const listed = (PROFILE[file] || []).includes(n) || Object.prototype.hasOwnProperty.call(DEVICE[file] || {}, n);
      if (!listed) unlisted.push(`${file}: ${n}`);
    }
  }
  // A failure here means: you added module-scope state. Decide whose it is.
  // If it holds anything read or decided AS the active profile, add it to
  // PROFILE above and drop it in that module's registerProfileCache(); if it
  // is the box's, add it to DEVICE with the reason.
  expect(unlisted).toEqual([]);
});

test('the table names nothing that is no longer there', () => {
  const gone: string[] = [];
  for (const [file, names] of Object.entries(PROFILE)) for (const n of names) if (!(found[file] || []).includes(n)) gone.push(`${file}: ${n}`);
  for (const [file, names] of Object.entries(DEVICE)) for (const n of Object.keys(names)) if (!(found[file] || []).includes(n)) gone.push(`${file}: ${n}`);
  expect(gone).toEqual([]);
});

test('every module that holds a profile’s state registers a function that drops it — and names each variable in it', () => {
  for (const [file, names] of Object.entries(PROFILE)) {
    const text: string = fs.readFileSync(path.join(SRC, file), 'utf8').replace(/\r\n/g, '\n');
    const at = text.indexOf('registerProfileCache(');
    expect({file, registers: at >= 0}).toEqual({file, registers: true});
    // the registration, and any function of this module it hands the work to
    const reg = text.slice(at, text.indexOf('\n});', at) >= 0 && text.indexOf('\n});', at) - at < 600 ? text.indexOf('\n});', at) : at + 200);
    const helpers = [...reg.matchAll(/\b([a-zA-Z]\w+)\s*(?:\(|\)|;|,)/g)].map(m => m[1]);
    let body = reg;
    for (const h of new Set(helpers)) {
      const def = new RegExp(`(?:export )?(?:const ${h} = |function ${h}\\()[\\s\\S]*?\\n\\}`, 'm').exec(text);
      if (def) body += def[0];
    }
    for (const n of names) expect({file, variable: n, dropped: new RegExp(`\\b${n}\\b`).test(body)}).toEqual({file, variable: n, dropped: true});
  }
});

// ------------------------------------------------------------ and it works
jest.mock('@react-navigation/native', () => ({NavigationContext: require('react').createContext(null)}));
import {api, setActiveProfile, setBaseUrl, _memoInternals} from '../../src/api';
import {clearProfileCaches, registeredProfileCaches} from '../../src/profileScope';
import '../../src/prefetch';
import '../../src/trailers';
import '../../src/usage';
import '../../src/party';
import '../../src/personSync';
import {queue, sent, resetXhr} from './fake-xhr';

const ok = (body: unknown) => ({status: 200, body: JSON.stringify(body)});

describe('the request cache', () => {
  beforeEach(() => {
    resetXhr();
    _memoInternals.clear();
    setBaseUrl('http://tv.test');
  });

  test('a list read as one profile is never answered to another (a kids profile within the minute)', async () => {
    setActiveProfile('grownup');
    queue(ok({movies: [{id: 'm18', title: 'Not for kids'}], shows: []}));
    const a = await api.library();
    expect(a.movies).toHaveLength(1);
    // the switch — even if nothing had emptied the store
    setActiveProfile('kid');
    queue(ok({movies: [], shows: []}));
    const b = await api.library();
    expect(b.movies).toHaveLength(0);
    expect(sent).toHaveLength(2);
    // and the kid's own answer is theirs to keep
    await api.library();
    expect(sent).toHaveLength(2);
  });

  test('More like this is one person’s row: asked again for the next profile, and gone on a switch', async () => {
    setActiveProfile('grownup');
    queue(ok({items: [{id: 'x', imdbId: 'tt9', title: 'Not for kids'}], personalised: true}));
    expect((await api.similar('movie', 'tt1', 'grownup')).items).toHaveLength(1);
    await api.similar('movie', 'tt1', 'grownup');
    expect(sent).toHaveLength(1); // kept for the same person
    expect(sent[0].url).toContain('/api/discover/similar/movie/tt1?profile=grownup');
    setActiveProfile('kid');
    queue(ok({items: []}));
    expect((await api.similar('movie', 'tt1', 'kid')).items).toHaveLength(0);
    expect(sent).toHaveLength(2);
    clearProfileCaches();
    expect(_memoInternals.keys()).toEqual([]);
  });

  test('search, recents and a person are never kept, the popular shelf only for whoever asked: each is asked as whoever is active', async () => {
    setActiveProfile('grownup');
    queue(ok({results: [], related: [], relatedLabel: null, pending: false}), ok({items: ['dune']}), ok({items: []}), ok({id: 'tmdb:1', name: 'A', photos: [], credits: []}));
    await api.searchAll('dune', {profileId: 'grownup'});
    await api.recentSearches('grownup');
    await api.popular('grownup');
    await api.person('tmdb:1', {profile: 'grownup'});
    expect(_memoInternals.keys()).toEqual(['library:popular']);
    expect(sent.map((s: {headers: Record<string, string>}) => s.headers['X-Profile'])).toEqual(['grownup', 'grownup', 'grownup', 'grownup']);
    setActiveProfile('kid');
    queue(ok({items: []}), ok({items: []}));
    await api.recentSearches('kid');
    await api.popular('kid');
    expect(sent).toHaveLength(6);
    expect(sent.slice(4).map((s: {headers: Record<string, string>}) => s.headers['X-Profile'])).toEqual(['kid', 'kid']);
  });

  test('a profile change empties it: the library list, the first catalogue page, Home’s kept rows', async () => {
    setActiveProfile('grownup');
    queue(ok({movies: [], shows: []}), ok({items: [], page: 0, hasMore: false}), {status: 200, body: JSON.stringify({rows: []}), etag: 'W/"1"'});
    await api.library();
    await api.catalog({type: 'movie', category: 'trending', page: 0});
    await api.home('grownup');
    expect(_memoInternals.keys().length).toBe(2);
    clearProfileCaches();
    expect(_memoInternals.keys()).toEqual([]);
    // Home is asked plainly again — no "If-None-Match" from the last profile's copy
    queue({status: 200, body: JSON.stringify({rows: []}), etag: 'W/"1"'});
    await api.home('grownup');
    expect(sent[sent.length - 1].headers['If-None-Match']).toBeUndefined();
  });
});

test('the modules that hold a profile’s state are all in the registry once loaded', () => {
  for (const name of ['api', 'prefetch', 'trailers', 'usage', 'telemetry', 'party', 'personSync', 'realtime']) {
    expect(registeredProfileCaches()).toContain(name);
  }
});

test('one module failing to clear does not stop the others', () => {
  const {registerProfileCache} = require('../../src/profileScope');
  let ran = false;
  registerProfileCache('zz-throws', () => {
    throw new Error('boom');
  });
  registerProfileCache('zz-after', () => {
    ran = true;
  });
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  clearProfileCaches();
  log.mockRestore();
  expect(ran).toBe(true);
});
