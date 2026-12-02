# Aurora Wrapped — "your year in the night sky"

Website, 2026-11-10 (agent `play-wrapped`). Code: `public/js/screens/wrapped.js` (the screen and
the share card), `public/js/wrappedrules.js` (pure words and rules), the Aurora Play kit in
`public/js/play/*.js` + `public/css/play.css` (section WRAPPED). Server: `src/telemetry.js`
`wrappedFor`, `src/routes/profiles.js` `/api/profiles/:id/wrapped`. Shots and recordings:
`docs/play/shots/wrapped/`.

> **2026-12-02 — the 2026 round** (agent `wrapped-2026`): a living sky behind the story, pieces
> carried from one chapter into the next, numbers that land, and three new chapters — your place
> on the household leaderboard, the loyalty card, the awards. What changed is in
> [Wrapped 2026](#wrapped-2026-the-living-sky-the-leaderboard-the-awards) below; the chapter table
> and the rules here are current. Pictures: `docs/play/shots/wrapped-2026/`.

## The idea

Wrapped was a grid of six number cards and a list of roasts. The numbers were right; nothing
*happened*. The redesign keeps every number and every joke and turns them into a story told in
Aurora's own world — the night sky:

- **Every night you watched is a star.** The sky you see behind the story is yours: the streak
  chapter lays every night you watched on a calendar of stars and lifts your longest run out of it
  into a constellation.
- **The reward is the viewer type**, a collectible card dealt face down, held for a drum-roll, then
  flipped — with the one meteor burst of the whole story. You can tilt it under the pointer and its
  foil catches the light.
- **The jokes land one at a time.** The intervention deals its lines like cards on a pile; each one
  slams down on top of the last.
- **And it leaves with you**: the finale is a 1080×1920 picture drawn on a canvas, made to be posted.

Why a story and not a nicer grid: Wrapped is read once in a while, start to finish, usually on a
phone. A story gives each number its own moment, lets motion carry the comparison ("136" alone is
a number; the odometer rolling to 136 and *then* "5 days and 16 hours, back to back" is a feeling),
and builds to a payoff. The plain page is still there for anyone who wants the table.

## Flow

`#/wrapped` → the story plays over the page (a fixed overlay, `js/play/story.js`).

- Segments of progress along the top fill like an aurora ribbon; each chapter moves on by itself
  at a calm pace (6–10 s; the intervention takes as long as its lines need; the finale holds).
- **Tap** the right two thirds / swipe left / → for next; **tap** the left third / swipe right / ←
  back; **press and hold** anywhere to pause (the chrome fades while you hold, as in a camera
  roll); Space or K pauses; Home and End jump; Esc / Back / ✕ closes; pull down on a phone closes.
  "Skip to the summary" is always there ("Skip" on a phone).
- Closing the story shows **All the numbers** — every stat as plain text in cards (the old grid,
  restyled), with **Play the story** and **Share the picture**.
- The page under a playing story is **not drawn until it is closed** (a full first layout of the
  page for nobody to see, measured at ~0.5 s on a throttled phone) — the screen holds its name for
  screen readers until then.

## The chapters (each left out when its data is missing — `chaptersFor`)

| # | Chapter | What moves | Needs |
|---|---|---|---|
| 1 | **Opening** — "Maya, your sky is ready." since <date> (the honesty about the window stays), nights · sittings · titles | a glow wakes behind the name; the words arrive one at a time; two meteors; the chips pop in turn | — |
| 2 | **Hours** — a gold odometer to "136", "hours watched", then what it feels like (`hoursFelt`) | the wheels roll and **land**: a ring goes out, a flare crosses, the number thumps, gold sparks, and a slow wheel of light turns behind it; the comparisons arrive after | — |
| 3 | **Your place** — "136 hours puts you… #3 of 9 on this Aurora" and the distances (`rankFor`) | the 136 is **carried** in from the chapter before; the place counts down from the bottom of the field while a gold star climbs a ladder of nameless rungs; it lands with the ring (sparks for the top three, a fountain for #1) | the server's `rank` (never for kids) |
| 4 | **Your number one** — a hand of the top five posters | dealt and fanned, gathered face down, shuffled, the winner flips up and glows — now with a ring of sparks | a top title |
| 5 | **The podium** — 2 · 1 · 3 on pedestals, 4 and 5 below | the winner's poster is **carried** from the hand onto the top step; a light on it; third then second drop in | 3 titles |
| 6 | **Genre DNA** — "Mostly Drama, with a Sci-Fi streak." | the bars race; the winner turns gold and a glint crosses it | 2 genres |
| 7 | **Your night** — "Saturdays, 9 pm." the week and the 24-hour dial | columns grow; spokes sprout; a gold hand sweeps once round the dial and stops on prime time | 3 sittings + hour/weekday totals |
| 8 | **The streak** — "13 nights in a row" | every night a star on a calendar; the streak's nights fly out into a constellation (unchanged) | a streak of 2 + nights |
| 9 | **Longest sitting** — "3:41 hours, in one go" | the clock rolls and lands with the ring; the ribbon fills; a quip | 2 sittings, ≥ 20 min |
| 10 | **The loyalty card** — "If Aurora had a loyalty card": ten places, a gold star a night, "Free*" on the tenth, "*It is never free." (`stampsFor`) | the card pops in over the full ones under it; the stamps come down one by one (a tick each on a phone); the nights roll up | 3 nights |
| 11 | **The awards** — "Nobody asked for these." up to four medals (`awardsFor`) | each award is handed over in turn: the card swings in, its medal spins round, a glint crosses it | 2 awards |
| 12 | **Your viewer type** — the collectible | face down, shimmer, drum-roll, flip, the burst (now drawn from ready pictures: lighter) + haptic; then the verdict; then the tilt | — |
| 13 | **The intervention** (kids: **The highlights**) | each line slams onto a pile | — |
| 14 | **Finale** — the share card and Share / Replay / All the numbers | the card pops in, a glint crosses it | — |

A one-sitting year runs Opening → Hours → Number one → Viewer type → Intervention → Finale.
Nothing watched: the **teaser** — a face-down card with a "?", "Your sky is still dark, Noa.",
the locked chapters as chips, and "Find something to watch".

## Wrapped 2026: the living sky, the leaderboard, the awards

### The look

- **The sky is a place now** (`js/play/skyroom.js`). Aurora **curtains** — a band of vertical rays
  along a wandering edge, the way the real thing hangs — are painted **once** on a 420×260 canvas
  and then only swayed (transform) and cross-faded (opacity). Each chapter has a **mood**
  (`wrappedrules.js MOOD` → `skyroom.js MOODS`: green, gold, rose, violet, teal); two canvases take
  turns, so a change of mood is one blit and a fade. Behind and in front, two layers of stars wider
  than the screen: the story **pans** across them as it moves on (the near stars further — depth),
  and a mouse leans them. A shooting star crosses now and then.
- **Carried pieces** (`story.js`, `data-carry`): the hours fly from their chapter into "136 hours
  puts you…"; the winning poster flies from the hand onto the podium. A copy moves by transform
  from where it was to where it will be; the new one appears as it lands. Forward only, never in a
  still story.
- **A chapter leaves at once.** The one being left starts leaving in the frame of the press; the
  next is drawn in the frame after, so its first layout (the dearest frame of any chapter) happens
  under a leave already running on the compositor instead of holding the press up.
- **Numbers land**: ring, flare, thump (`.is-landed`), and `js/play/sparks.js` — a burst drawn from
  one small ready-made picture per colour on a canvas only as big as the burst (the old meteor
  burst made a gradient per meteor per frame on a canvas the size of the stage).
- The progress segments fill with the aurora gradient.
- **Reduced motion**: the same painted sky, held still; a mood changes at once; every new chapter
  is at its final state (the place shown, the card stamped, the awards all there); nothing is
  carried, nothing bursts.

### The leaderboard (`src/lib/wrappedrank.js`, `telemetry.hoursBoard`, the route)

- **What is ranked**: seconds watched per profile over the same window Wrapped itself counts (the
  session store) — the place always agrees with the hours beside it.
- **Who is in the field**: every profile on the server **except** children-mode accounts and
  anyone under **one hour**. A person who is not in the field gets no place (no chapter). Alone in
  the field: no place either.
- **What leaves the server**: `rank: { rank, of, behindSec, aheadSec }` — this person's own place,
  the size of the field, and the distance to the nearest person above and below. **Never a name,
  never another person's hours.** In a field of **two** the distances are left out as well (a
  distance to "the other one" would be that person's hours). Equal seconds share a place.
- **Cost**: one walk of the sessions for everyone, held five minutes (`hoursBoard`); a request
  only filters a handful of profiles.
- **Test / QA profiles are NOT left out yet** — the code has no marker for them (see the report;
  elia decides how they should be marked).
- **The words** (`rankFor`): "#3", "of 9 on this Aurora", then up to two lines — "14 hours behind
  #2. A project for next year." · "41 minutes behind #2. One more film would have done it." ·
  "Nobody even came close: 30 hours ahead of #2." · "#5 is 40 minutes behind you. Keep one eye
  open." · "Last place. Someone in this house has to go outside. It's you."
- **The share card** shows "#3 of 9 · most hours on this Aurora" only when it flatters: top three,
  or the top quarter.

### The new numbers (`telemetry.wrappedFor`, all additive, each `null` when the year has none)

| Field | What it is | Rule |
|---|---|---|
| `binge` | `{ title, day, episodes }` | the most different episodes of one show in one local day; 3 or more (the award asks for 4) |
| `rewatch` | `{ title, episode, times }` | watched time against the title's own length: 1.8 lengths or more, rounded |
| `abandoned` | `{ title, watchedSec, pct }` | a film (not an episode) of 40+ minutes given 10+ minutes, never past 60 %, untouched for 14 days; the one given the most time |
| `earliest` | `{ h, m, title }` | the earliest start between 04:00 and 11:59 |
| `latestStart` | `{ h, m, title }` | the latest start between 00:00 and 03:59 |

### The awards (`awardsFor`: up to four, in this order; kids get the kind ones, said kindly)

| Award | When | Line |
|---|---|---|
| Binge of the Year | `binge.episodes` ≥ 4 | 6 episodes of “Kingdom of Ash” on 5 August. “Next episode” never stood a chance. |
| The Unfinished Business Award (not kids) | `abandoned` | You left “The Glass Orchard” at 12% and never came back. It waited up. |
| The Again, Again Award | `rewatch.times` ≥ 2 | “Signal Lost”, 5 times over. You know how it ends. You checked. |
| The Early Bird | `earliest` before 8 am | Play pressed at 6:12 am. “Paper Lanterns” before breakfast. Brave. |
| Last Light On (not kids) | `latestStart` 1 am or later | You started “Signal Lost” at 3:10 am. Tomorrow-you was not consulted. |
| The Closer | ≥ 5 finished, more than started | 9 titles finished. The end credits know your face. |
| The Buffet Award | ≥ 20 titles | 25 different titles. You tried everything on the menu. |
| The Sofa Marathon | a day of 5 hours or more | 5.8 hours on 5 August. The couch filed for overtime. |

### The loyalty card (`stampsFor`)

A stamp for every night watched, ten to a card: "115 nights. 11 cards filled." · "5 more nights
to a full card. The reward is another card." · on a full card: "The tenth stamp gets you nothing.
You knew that. You came anyway." Kids: "115 nights of stories. Every one earned a star."

All of it is on **All the numbers** too (three new tiles), and nothing new is said to a kids
profile that teases.

## The viewer type (`viewerType`, tested in `test/wrapped-rules.test.js`)

Each rule scores how far past its bar the stats go (1 = just there); the highest wins, a tie goes
to the earlier row; fewer than three sittings is always The Newcomer; nothing past its bar is The
Casual. Deterministic — the same year is always the same card.

| No. | Type | Bar (score = stat ÷ bar) | Verdict |
|---|---|---|---|
| 01 | The Night Owl | 5 sittings after midnight, or 20 % of the hours started 0–5 am | Your bedtime is a rumour. The moon thinks you work together. |
| 02 | The Marathoner | a 5-hour day, or a 3-hour sitting | Breaks are for people with less ambition. |
| 03 | The Loyalist | 40 % of the hours on one title | You found your show and you are not leaving. Ever. |
| 04 | The Creature of Habit | a 9-night streak | Same time, same couch, same you. The couch wants partial custody. |
| 05 | The Finisher | ≥ 3 finished and 60 % of started-or-finished finished | You actually finish things. Suspicious, but impressive. |
| 06 | The Sampler | ≥ 8 titles over ≥ 10 sittings, 35 % titles per sitting | Three episodes and a vibe. Next! |
| 07 | The Genre Hopper | ≥ 4 genres, the top one ≤ 30 % | No genre can hold you. Your taste has a passport. |
| 08 | The Weekend Warrior | 62 % of the hours Friday–Sunday | Monday to Thursday you're a citizen. Friday, a legend. |
| 09 | The Pocket Watcher | 60 % on a phone | There's a big TV in the house and you chose a phone. Iconic. |
| 10 | The Newcomer | < 3 sittings | Every legend starts with a pilot episode. |
| 11 | The Casual | nothing past a bar | A little here, a little there. Very healthy. Slightly boring. |

Each type has its own small constellation (the card's art) and a kinder verdict for kids.

## Kids profiles

Today's Wrapped had no kids rule (a kids profile was roasted like anyone). Now: the same story and
the same types, kinder verdicts, and "The highlights" (`kindWordsFor`) in place of the roasts —
never a roast to a kids profile, whatever the server sends.

## The roasts

`interventionFor`: the server's own `w.roasts` (branch `remarks`: a bank that says something
different each visit, up to four ready lines) used **as sent** when it is a non-empty array; else
the local rules (`roastsFor`, the same sentences as the phone's `wrappedWords.ts`). A 140-character
line fits the card at 375 px (tested).

## The share card

1080×1920, drawn on a canvas (`paintShareCard`, the kit's `sharecard.js` helpers, no libraries):
the night sky with aurora light, "AURORA WRAPPED", the profile's name and "since <month year>",
the hours in gold, the viewer type with its constellation and verdict, the number one with its
poster (same-origin, or a drawn stand-in), three tiles (top genre, best streak, your night), the
mark. Heights flow from the content (two-line names and verdicts are measured). **Only the
profile's own name and its stats** — no other profile, no device, no address, no roasts.
Share: the Web Share sheet with the picture where the browser can share files (phones), else the
picture is downloaded (`aurora-wrapped-<name>.png`) with a toast. Painted once, during the
intervention, so it is ready by the finale without a long task in the middle of a reveal.

## Reduced motion, keyboard, screen readers, TV browsers

- `prefers-reduced-motion`: the page first; "Play the story" plays it **still** — every chapter at
  its final state (the deal shows the winner in front, the odometer the number), no auto-advance,
  no pause button, moved by hand. Nothing animates (tested with `getAnimations()`).
- The story is a `role=dialog` with its own focus scope (the app's `focus.js`): arrows and Back come
  through the app's key hub, so a TV remote in a TV browser works the same; Tab stays inside.
  Visible focus rings; every control is a real button.
- A live region says each chapter in words ("3 of 11. Your number one: Northern Static, 45 hours.").
- Hebrew / long titles: `dir=auto` everywhere a title is shown; titles clamp to two lines; the share
  card wraps and ellipsises by measurement.

## Sizes

320 px phones to 2560 desktops. Short phones and phones on their side: chapters scroll when still,
the podium and genres compact, the viewer-type card goes beside its words. Big screens (≥ 1800×1000,
≥ 2300×1300) multiply the stage by `--play-scale` (1.3 / 1.65) so a TV or a 4K monitor gets a
bigger story, not an emptier one. Both looks: the story brings its own room, so glass and legacy
look the same.

## Performance (390×844, CPU ×4, main-thread frames per chapter)

`node tools/play-demo/wrapped-rig.js perf` plays the whole story by itself on a phone-size page
under CDP CPU throttling ×4 and counts requestAnimationFrame intervals per chapter (an interval of
n frames is n−1 dropped). Two runs each, this PC, 2026-12-02:

| | chapters | frames | dropped | rate | frames over 50 ms |
|---|---|---|---|---|---|
| before (master bf5f4c90) | 11 | 5,066 / 5,076 | 68 / 66 | 1.3 % | 10 / 11 |
| after (wrapped-2026) | 14 | 6,718 / 6,702 | 83 / 84 | 1.2 % | 16 / 16 |

Per chapter, after (dropped; before in brackets): opening 0 (0) · hours 15 (3) · rank 2 (new) ·
top 17 (17) · podium 4 (5) · genres 11 (4) · night 0 (1) · streak 1 (1) · longest 1 (1) ·
stamps 5 (new) · awards 1 (new) · type 17 (31) · roasts 9 (5) · finale 0 (0). p50 17.6–17.7 ms and
p95 18.1–18.3 ms in every chapter, before and after.

What the long frames are (the rig prints each one with when it happened):

- **A chapter's first draw** (the first 50–200 ms: hours, top, genres, stamps, type): building the
  chapter and its first layout and paint — 90–210 ms at ×4. These are the bulk of the count, before
  and after. They are not seen as a stutter any more: the chapter being left starts leaving in the
  frame of the press and the new one is drawn in the next, so the cost lands under a transform /
  opacity leave that runs on the compositor (a frame counter on the main thread still counts it).
  Hours grew (3 → 15) because the wheel of light and the sparks' pictures are made in that hidden
  frame on purpose, instead of at the landing where they would be seen.
- **The viewer type's flip** (one frame ~2.3 s in, 160–177 ms at ×4; 230 ms before): the card's
  front face is first painted as it turns — at the moment the card is edge-on. The burst that
  follows is the new light one and no longer adds to it.
- **The share card** (two frames at the start of the intervention, 53–106 ms): painted in slices
  now, with a breath between them.
- Everything else that moves is transform or opacity on its own layer (the sky's curtains and
  stars, the carried pieces, the countdown, the stamps, the medals); the two canvases that animate
  (sparks) are small and draw from ready pictures.

While the story covers the page, the page holds still and its own room is hidden; after leaving,
no animation of Wrapped remains (tested with `getAnimations()`).

## For the phone and TV ports

### 2026 on the TV and the phone (2026-12-02, step 2)

The rules are ported (`tv-native/src/play/wrappedRules.ts`: `rankFor`, `ladderFor`, `awardsFor`,
`stampsFor`, `fmtGap`, `timeLabel`, `MOOD`, the new `chaptersFor`), and the twin test
(`__tests__/logic/play-wrapped.test.ts`) holds them to the website's answers again — every
chapter, on the named years and 400 drawn ones.

| | TV (`screens/Wrapped.tsx`, `play/wrapped/`) | Phone (`phone/play/Wrapped*.tsx`) |
|---|---|---|
| Your place | the countdown (one column of numbers behind a window) and the climb on one clock, a glow and a small burst of 8 for the podium; the words beside it | the website's chapter: countdown, climb, a tick when it lands, sparks for the podium |
| The loyalty card | the card with the full ones under it, stamps coming down in turn | the same, tilted like the website's, a tick a stamp |
| The awards | a 2×2 of tiles, handed over one at a time, each with a gold medal | a column of cards, one at a time |
| The sky | `play/Sky.tsx`: ONE baked curtain (`assets/play-curtain.png`, `tools/gen_wrapped_curtain.py`), drawn twice, tinted with the chapter's mood; a 0.9 s cross-fade and a short slide when the chapter changes, and nothing in between — no sway, no loop, no blur (a weak TV GPU) | the same component, a little stronger; the segments fill with the aurora |
| All the numbers | (the TV has no such page) | three new tiles: the place, the card, the awards |
| Not ported | carried pieces, the ring / flare / wheel of light, medal glyphs (every medal is the star), the share card's new look and its rank line | the same |

**The TV's remote** (changed 2026-12): RIGHT is next, LEFT is back, **OK holds the story and OK
again lets it go on** (it used to be "next"; PLAY/PAUSE still holds too), BACK closes. Under calm
(no clock) OK is "next". The opening says so: "Right for next · Left to go back · OK to pause".

**Wrapped season's shortcut on Home** (`tv-native/src/wrappedSeason.ts` — ONE end moment for both
apps: `2026-12-31T22:00:00Z`, which is 2027-01-01 00:00 in Israel; tested in
`__tests__/logic/wrapped-season.test.ts`):

- **TV**: a key with a gold star, "Your 2026 Wrapped", the LAST key of the hero band (after Details /
  mute / parties). Last on purpose: every other key keeps the index the focus code knows it by, RIGHT
  on it turns the slide as RIGHT on the last key always did, and Home's hand-driven column (its
  measured rows and slide targets) is not touched — a strip between the hero and the first shelf
  would have been a new stop in that machinery. No shimmer on the TV (a loop on Home redraws the
  whole screen every frame). BACK from Wrapped lands on the key again.
- **Phone**: a strip under the greeting, above the shelves: the night with the curtain hung in it, a
  gold medal, "Your 2026 Wrapped is ready" / "See your year", one glint when it first shows, then
  still.
- A Home left open over midnight lets go of it by itself (`useWrappedShortcut`). Wrapped itself
  stays where it always was (Settings on the TV, More on the phone). Control id: `home.wrapped`.

**On the Mi TV** (QA build vc301, a private seeded server, `dumpsys gfxinfo` over the whole story
playing by itself — it draws every frame, the progress segment is filling):

| | frames | p50 | p90 | p95 | p99 | janky |
|---|---|---|---|---|---|---|
| before (master, vc300, 11 chapters), two runs | 4,802 / 4,806 | 18 ms | 19 ms | 19–20 ms | 20–31 ms | 0.52 % / 0.56 % |
| after (14 chapters, the sky), two runs | 6,436 / 6,443 | 18 ms | 19 ms | 20 ms | 23–25 ms | 0.54 % / 0.51 % |

Per chapter (one run): p90 19–21 ms everywhere except number one (30 ms — the card's flip, as
before) and the loyalty card (26 ms, while the stamps land); p99 20–34 ms. The very first story
after an install was slower (p90 30 ms): pictures and code being warmed, gone on the second run.

Pictures: `docs/play/shots/wrapped-2026/tv/` (screen captures taken on the Mi TV) and `/phone/`
(the Pixel 9 emulator).

The rules are pure and ready to port 1:1 (`wrappedrules.js` → `tv-native/src/phone/wrappedWords.ts`
already holds `roastsFor`): `hoursFelt`, `viewerType` (the table and the constellations),
`kindWordsFor`, `interventionFor`, `chaptersFor`, `skyLayout`. The server fields are shared.
See the final report for a per-chapter parity note.
