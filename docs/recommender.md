# The recommender

How Aurora decides what to put in "Picked for you", "Because you finished …",
"More like this" and the rows around them. One engine on the server
(`src/media/recs/`); the website and the TV app both read its output.

No training, no new dependency: titles are described by sparse feature vectors
built from catalogue data, a person by a signed sum of the vectors of what they
watched, and every score can be broken down and read. One optional file,
[made by hand](#people-who-loved-this-also-loved), adds what other people loved.

## Layers

| file | what it is |
| --- | --- |
| `recs/titleindex.js` | What is known about a title, on disk (`data/cache/recs-titles.json`). Full records from one TMDB call; "lite" records from a catalogue card with no network. |
| `recs/taxonomy.js` + `taxonomy.json` | Canonical genre names; TMDB's keyword folksonomy mapped onto ~110 themes. |
| `recs/features.js` | A title as eight unit vectors; similarity between two titles. |
| `recs/person.js` | A profile's stored history as per-title evidence; the taste model. |
| `recs/rank.js` | Scoring, the diversity + calibration re-rank, the rows. |
| `recs/alsoloved.js` | "People who loved this also loved …", from an optional file. |
| `recs/index.js` | Glue: caches, `/api/home` rows, the per-profile re-order of "More like this", the daily sync. `ALGO` lives here. |
| `recs/tmdb.js` | The one door to TMDB: paced (~9 requests/s), retried once, counted. |
| `vibe.js`, `similar.js` | "More like this" (the vibe ranker, v5) and its row cache. |
| `homerows.js` | Which rows Home shows: at most eight, in reading order, no title twice. |

## A title (`features.js`)

| block | built from | weight in title-to-title similarity |
| --- | --- | --- |
| `kw` | TMDB keywords, weighted by rarity across the index (stop-listed paperwork such as "based on novel" weighs nothing) | 0.24 |
| `theme` | the taxonomy's themes | 0.22 |
| `genre` | canonical genres; first-listed weighs most, common genres are discounted | 0.17 |
| `link` | TMDB's "recommended with" lists as a graph (the one collaborative signal available) | 0.12 |
| `people` | director / creator 1.0, writer 0.5, cast 0.6 falling by billing | 0.09 |
| `meta` | decade (neighbours count 0.4), language, film/series, runtime band, age band, country | 0.07 |
| `plot` | the synopsis' most telling words (TF-IDF) | 0.06 |
| `col` | the franchise (a bonus when shared, never a penalty) | 0.03 |

Plus priors used in ranking: a vote-shrunk rating (a 9.1 from 12 votes is not a
9.1), log-popularity, and freshness.

## The taxonomy

Six groups: **plot** (heist, whodunit, revenge, time travel, courtroom…),
**mood** (slow-burn, feel-good, dark comedy, mind-bending, satire…), **setting**
(space, dystopia, small town, wartime, prison…), **character** (found family,
coming of age, antihero, underdog…), **subgenre** (cyberpunk, neo-noir,
superhero, folk horror, epic fantasy…) and **form** (true crime, mockumentary,
anthology, anime…).

A theme matches a title by keyword (exact), by a keyword containing one of the
theme's `has` fragments, or by its `plot` pattern in the synopsis. One keyword
is weak evidence (0.7), two are solid (1.2), three or more settle it (1.5); the
synopsis alone is 0.4. `onlyGenres` fences a theme in ("slasher" needs Horror
or Thriller). Only a theme listed under `says` (at the end of the file) is ever named, in a
reason or as the heading of a row; the others shape taste in silence ("suspenseful" is true of
a title, not a reason to pick one).

It is a data file. To extend it:

```
node tools/recs-eval/keywords.js --top 200
```

prints how much of the index the taxonomy explains (currently ~96% of titles
have at least one theme) and the most common keywords no theme claims yet.

## A person (`person.js`)

Signals and weights are the table at the top of `person.js`. In short: ratings
(±3 … ±2), titles picked as loved (+2.5), "Not for me" in the swipe picker
(−1.0, see below), a finished film (+1.6, +0.8 more for
a rewatch), a series by how far they went (6+ episodes +2.0 … dropped after the
pilot −0.4), a binge (+0.5), My List (+1.0), marked watched
(+0.6), gave up early (−0.8), removed from Continue Watching (−1.0), and the
genres picked in Settings (a prior on genre only).

**"Not for me"** (the swipe picker, `#/taste`; `dislikedTitles` in the profile
state) is a title judged by its poster and a line, never watched — so it is
the lightest negative there is, and aimed. A title known only by it pushes the
taste vector on what it is ABOUT (the genre, theme and keyword blocks — not
language, decade, cast) at half weight, and as a dislike anchor it only repels
titles more than 0.2 similar to it (`NOPE_BLOCKS`, `NOPE_TASTE`, `NOPE_FLOOR`
in `person.js`; the floor is applied in `rank.js`). It also keeps the title
out of recommendations. Why those three, measured on the personas:

```
node tools/recs-eval/negatives.js [--examples]
```

says "Not for me" to the three best-placed titles of a persona's stray genre
and checks that they leave the row, that the genre's share falls, that their
ten nearest titles sink, that what is not like them stays (>= 70%), and that
three "no"s at the far end of the order leave the row alone (>= 85%). With the
full weight on every block a far-away "no" reshuffled up to 45% of a row.
"Haven't seen" is stored (`tasteSkipped`) only so the picker does not ask
again; it is not a signal.

**The question at the end of a film or a season** ("Loved it / It was good /
Not for me") is kept as 5, 4 or 1 stars, so it is a rating like any other and
the rows hear it within a minute. One route, for every screen:

```
POST /api/profiles/:id/verdict   { itemId, ask: true }  -> { ask }
     true = show the question now. Said once per title and person, whichever
     screen asks first; never for a title with stars, never in children mode.
POST /api/profiles/:id/verdict   { itemId, verdict: "loved" | "good" | "notforme" | null }
     -> { itemId, stars, ratings }    null takes the answer back
```

`itemId` is whatever was playing (a film, an episode, a stream) or the title.

Time works on two scales at once: weight × (0.65 · half-life 180 days + 0.35 ·
half-life 14 days). Undated signals count 0.7.

Two things were added to the stored profile state for this (both additive):
`dismissed` (title → when it was removed from Continue Watching unfinished) and
`plays` on a progress row (a watched-through title started over at least six
hours later).

What is **not** used, because the data does not exist or is not tied to a title:
trailer plays, time spent on a title page, time of day. `watch-sessions.json`
names a title only by its display string.

## Ranking and rows (`rank.js`)

`score = (0.6 · taste + 0.4 · nearest − 0.6 · dislike) × quality prior + freshness + household + daily jitter`

- **taste**: the person's vector against the title's, block by block.
- **nearest**: closeness to the liked titles nearest to it (top 3).
- **dislike**: closeness to something abandoned, dismissed or rated down.
- The jitter is seeded by (profile, day): rows are byte-stable within a day.

Re-rank (greedy): `0.75 · score − 0.25 · similarity to what is already picked − 0.8 · KL(person's genre mix ‖ row's genre mix)`, one title per franchise.

Rows, in order — no title appears in two of them, nothing watched appears at all:

| id | title | built from |
| --- | --- | --- |
| `recommended` | Picked for you | the calibrated, diversified best |
| `because-<imdbId>` (≤2) | Because you loved / watched X | the neighbourhood of one strongly liked title, only what has a tie to it |
| `theme-<slug>` (≤2) | More heists | a theme that at least two liked titles, and each title in the row, clearly carry |
| `person-<tmdbId>` (≤1) | From the director / creator of X | a maker behind two liked titles, or one loved one |
| `stretch` | Something different | well-rated titles outside the person's usual genres and far from everything they liked |

Every item carries `why`, which in `recommended` (and in Home's large picture) may be nothing;
every row carries `reason` and (optionally) `sub`.

**Why this title** (`reason.js`: the large picture, the cards, the rows' headings, and with them
Help me choose on the website and in the apps, which shows the `why` it is given). The ranking goes by loose likenesses; a sentence that is read has
to be true. So it asks for evidence of its own, in this order, and says nothing without any:

- *Loved by fans of X* (`alsoloved.js`): the figures say so, and the two share a main genre.
- *Because you loved X*: the same series of films or maker, one recommended beside the other, four
  titles recommended beside both, or the same clear subject in the same kind of story. Two crime
  stories need the subject in any case (Lupin is no reason for DCI Banks). Never a children's film
  for one for grown-ups.
- *You keep coming back to heists*: the title clearly carries the theme, and so do three they have
  watched (My List does not count). "Clearly": two of the keywords listed for it under `says` in
  `taxonomy.json`, or one and its synopsis. What is private is not listed there and never named:
  whom somebody loves, grief, faith.
- *Because you watch a lot of crime stories*: what the title mainly is, and a third of what they
  watched. Not Drama, Adventure, Mystery or Family, which are true of nearly anything.

"Seen before" begins at ten seconds, where Continue Watching takes a title (`continuerow.js`,
`begun`): opened for less, it can still be suggested.

Cold start (almost no history): the Settings genre picks + what other profiles
in the household have liked in the last 90 days + quality. No picks and no
household: no personalised rows. Home is then what is new, what is popular and four genre shelves.

Children mode: candidates are filtered by the same rule as the kids gate
before ranking (so the rows are full, not filtered down), and the gate in front
of the router still has the last word.

## People who loved this also loved

`recs/alsoloved.js`, only in "Picked for you", and only when the server has
`data/alsoloved.bin` (3 MB, all of it in memory). No file: the recommender
without it, to the byte. Never in children mode.

The file says, for the 12,000 films people rate most, which 80 films were loved
by the same people, and what the public thinks of each. It is made by hand from
the **MovieLens 32M** ratings of **GroupLens Research, University of
Minnesota** (F. M. Harper and J. A. Konstan, "The MovieLens Datasets: History
and Context", ACM TiiS 5(4), 2015). Their terms: no commercial use, passed on
only under the same terms, credit where it is used. So neither the ratings nor
the file ever go into the repository or a release.

```
node tools/alsoloved/build.js <folder with ratings.csv and links.csv> --out alsoloved.bin
```

(a minute, 1.5 GB of memory), then copy it into the server's data folder. It is
read when the index is next rebuilt: at a start, or in the daily round.

What it does to a list:

- the films it knows change places **with each other**, and only with films
  about as famous, so the list has as many famous and little-known ones as before;
- series and films newer than the ratings (October 2023) keep their exact places,
  in the list and in the row;
- it speaks only as loudly as films are a share of what is known of the person,
  and not at all below three liked films it knows;
- a title it moved for a clear reason says so: "People who loved Arrival also
  loved this".

### Was it worth it?

`tools/recs-eval/alsoloved.js` gives people left out of the file a new Aurora
profile and compares the list with what they really loved. 2,000 people no
setting was chosen on, a profile that finished or gave up on N films:

| films known | loved ones among the first 16 (ndcg) | loved before disliked | 2 stars or less | different titles shown |
| --- | --- | --- | --- | --- |
| 3 | +30% (27 to 34) | 59% -> 65% | 4.3% -> 3.9% | 104% |
| 5 | +35% (32 to 38) | 61% -> 68% | 4.0% -> 3.6% | 99% |
| 10 | +38% (34 to 41) | 63% -> 71% | 3.6% -> 3.0% | 102% |
| 40 | +35% (32 to 38) | 65% -> 74% | 3.1% -> 2.5% | 103% |

With stars instead of watching: +37% at 10. The finished row, series and new
films included: +16% to +25%. Predicting the next year of somebody's ratings
(10 films): +31% (22 to 42) with a fresh file, **+16% (7 to 27) with one three
years old**, which is what the MovieLens file is at the end of 2026. In the
finished row the old file's gain is +8%, and its range touches zero (-0.4 to
17). With the fresh file the next-year lists showed 11% fewer different titles.

These are MovieLens people. On our own server the evidence is thin: eight
profiles have enough liked films to try it on. Each liked film hidden in turn
(117), its middle place went from the top 18% to the top 12%, but 55 came back
higher and 47 lower, and those in the top 1% went from 27 to 25. That proves
neither gain nor harm.

It costs about 10 ms more per Home build, on top of about 30 ms of scoring; built
once per person and kept until something changes.

A plain count would have lied: the most popular films, the same for everybody,
beat the recommender by 51% on it, because films anybody rated are mostly
famous. Hence the comparison at equal fame.

### Why not "critics who rate like you"

The first idea was to match each person with the raters who agree with them and
listen to those above 80%. Same people, same fame control, 10 finished films:

| | against the recommender without it |
| --- | --- |
| the rule as first written: raters 80% in agreement, averaged | +1.4% (0.5 to 2.4) |
| the best tuning found (20,000 raters, the closest 300) | +36% (33 to 40) |
| film to film (shipped) | +43% (39 to 48) |
| both | +47% (42 to 52); over film to film alone +2.6% (1.4 to 3.7) |

Agreement says little about a single rater: a film in the top fifth of *any*
rater was liked by 65% of people, one of their 30 closest raters by 65% to 68%.
What carries is what thousands of people have in common, which the film-to-film
table holds in an eighth of the space. Worth another look when most people have
40 rated films, or when the data reaches the present.

## Where the knowledge comes from

Only TMDB (free; the key already configured), through `recs/tmdb.js`.

| what | calls |
| --- | --- |
| a film → full record (keywords, credits, franchise, ratings by country, recommended + similar ids) | 1 |
| a series known only by its IMDb id | 2 (`/find` first) |
| a liked director's / creator's other work | 1 per maker per week |
| the best titles carrying a liked theme's keywords | 1 per theme per week |

The daily task `recommendations` (`recs.sync()`): learns what profiles touched,
upgrades catalogue cards to full records, then steps along each person's top
titles, makers and themes. Budget per run: 350 detail calls (1,200 on a first
run), 90 per profile for expansion, 40 for refreshing stale records. The index
is capped at 5,000 titles; the least-voted untouched ones are pruned.

Every title the "More like this" ranker enriches is also kept — rows people
open widen the index at no extra request.

Without a TMDB key, or with TMDB unreachable, the index still holds lite
records (genre, year, rating, synopsis) for everything in the catalogue and the
library; ranking and "More like this" run on those.

## The ALGO rule

`ALGO` in `recs/index.js` is part of every cache key. Bump it whenever ranking
changes — weights, signals, features, row rules, the meaning of a theme (now
3: people who loved this also loved, 2026-12-22). The
"More like this" rows on disk have their own `ALGO` in `similar.js` (now 5),
same rule.

## Evaluating a change

```
# the index the evaluation runs on (this checkout's data/, never the live server's)
TMDB_API_KEY=… node tools/recs-eval/build-index.js --library http://localhost:4000/api/library --profiles <profiles.json>

# old vs new: household replay (aggregates only), personas, item-to-item
node tools/recs-eval/eval.js --profiles <profiles.json> --ablate --examples

# end to end in a private copy of the server: latency, memory, invariants, the rows
node --expose-gc tools/recs-eval/bench.js --rows
```

`eval.js` never prints a household member's name or a title from their
history; the examples it prints are for the synthetic personas in
`tools/recs-eval/personas.js`.
