# Downloads

How a title gets from a request into the library. The engine is **aria2**, a
separate process the server starts and talks to; the queue and every decision
are Aurora's.

| File | What it does |
| --- | --- |
| `src/media/downloads.js` | The queue: it does the I/O and acts on the rules below |
| `src/media/dlhealth.js` | Is a download alive: starting, ok, slow, stalled or dead |
| `src/media/dlprio.js` | Who goes first, and holding others back for it |
| `src/media/dlfallback.js` | Which copy to try next, and whether the file is the right one |
| `src/media/dlrace.js` | A second copy of the same quality raced against a slow one |
| `src/media/langcheck.js` | What language the finished file really speaks |
| `src/media/aria2.js` | The engine and its options |

The rules are plain functions with a `DEFAULTS` table each; `config.json` can
override them with `"downloadHealth"`, `"downloadPriority"` and
`"downloadEngine"`. Tests: `test/dlhealth`, `dlprio`, `dlfallback`,
`aria2-args`, `aria2-engine`, `badreleases`, and `dlv2-queue`, which plays the whole queue on a fake engine and
a fake clock. `tools/dl-rig/` runs the real flows against the real aria2 and a
swarm that lives on this machine (nothing leaves it).

## The way through

1. **Asked for.** The same title at the same quality joins a download already on
   its way. When the disk is nearly full the job waits for the admin.
2. **Queued** by class, then by who has waited longest.
3. **Fetched** into a staging folder on the local disk.
4. **Checked.** The file list is checked as soon as it is known (a program, an
   archive, only a sample, another episode, or a kind of file the library does
   not list, like `.ts`, is a fake). The finished file must
   be a real video, and its language is read from its audio tracks.
5. **Landed**: linked (Linux, same disk) or copied into the library under a
   hidden name and then put in place, with subtitles and a cover.

## When a copy is not coming

| Signal | Stalled: gives up its slot | Dead: on to the next copy |
| --- | --- | --- |
| No torrent details | 3 min | 10 min |
| Details, nobody to connect to | 3 min | 8 min |
| Connected, nothing new, no seeder | 4 min | 12 min |
| Connected, nothing new, a "seeder" that sends nothing | 4 min | 20 min |
| The people connected do not have the missing pieces | - | 6 min |
| Under 48 KiB/s for 3 min | only while the line has room | never |

A stalled download keeps looking (four at most), so a seeder that comes back is
used at once. It counts as healthy again after 2 MiB, or at 96 KiB/s. All timers
run on a clock that cannot jump, and time in which the computer slept or the
engine did not answer counts against no download.

**The next copy** comes from the normal source list: never one already tried or
blocked, a cinema copy, a dub (unless the first was one) or the wrong size; the
same resolution first, then one step down, then one step up if it is not much
bigger. An ordinary copy far smaller than the one asked for (a remux of 60 GB)
is taken when nothing of about its size is left. It switches in place: same job, same slot. The copy given up on is
remembered for three days as dead or as one that did not work, or as fake for good. At most four copies, then
the job waits (15, 30, 60, 120, 240 minutes) and fails in plain words. A fake, or
a copy in the wrong language, is never fetched twice: with nothing else left only
the list is looked at again.

A full disk is not a failure: the job is held with its bytes and carries on when
there is room.

## Who goes first

| Class | What it is |
| --- | --- |
| Watching now | the next episode of what someone is watching, or a download being watched as it lands |
| Asked for | a person's own download, another version, try again |
| Next episode | smart downloads, for later |
| Background | a new episode of a show somebody had caught up with, the one after next |

- "Downloads at once" (Admin → Library → Download rules, 1-6, 2 while someone watches) counts
  downloads that are alive. One torrent counts once, however many of its episodes
  are wanted. At most three per person.
- A waiting job moves up a class every 30 minutes, never past "Asked for".
- "Watching now" starts at once, up to two past the setting. When it is quick
  (1.5 GB at most, ten seeders, about six minutes) the lower classes are held to a
  trickle until it is in: 12 minutes at most, and a person's own download for at
  most 20 minutes in two hours.

## The language check

The finished file's audio tracks say its language (a track's title before its
tag; the release name counts too).

- For a "Wrong language" replacement: right lands; wrong is blocked and the next
  copy is tried; unknown lands and the person is told to say so if it is wrong.
- For any other download: checked only when the person chose an audio language.
  Wanted is that language or the title's own. Wrong goes to the next copy, but
  lands anyway when there is none, and says so. A copy listed as a dub, which only
  a person ever picks, lands as it is.

"Tell me when it's ready" (Settings) decides whether a person hears about a title
they asked for: in the app, and by push on devices that allowed it.

## Where a person finds it

- **On its way**: Downloads, "Getting ready", a line each.
- **It has come**: a row on Home, "Ready to watch" (`src/media/readyrow.js`), until they go on
  with it, for a month at most, or until they take it off. A show is one card.
- **On the device in their hand**: Downloads, "On this device", and nothing else. A title
  Aurora has and this device has not is never on that page.

`mine` is true for whoever asked, and for whoever asked for the same thing after them
(`also`): each can stop it or take it off for themselves alone. `POST
/api/downloads/:id/dismiss { profile, undo? }` takes a failed one off the page, or a finished
one off the row; `undo` puts it back.

A file that has gone (deleted, tidied up, replaced) goes from the row and from every open
page by itself. An old address of it answers 404 with `was` (`{ imdbId, type, title, season?,
episode? }`) and `now` (the id the same title has today, or null): `src/media/gonetitles.js`,
kept in `data/gone-titles.json`. The website and the apps play `now`, or say which title it
was and offer to get it again.

## For the admin page and other clients

`GET /api/downloads` and the `download_update` / `download_new` messages carry one
shape per job (`publicJob` in `downloads.js`):

| Field | Meaning |
| --- | --- |
| `note` | what is going on, in one plain sentence; show it as it is |
| `priority` | `{ cls, base, label, urgent }`: the class now, and the one it was asked in |
| `health` | `{ state, code, why, countsAsRunning, since }` while downloading |
| `sources` | `{ tried, max, retries, given }` once a copy was given up on |
| `heldBack` | `{ since, for }` while another download goes first |
| `retryAt` | when a job without a copy tries again |
| `etaSec`, `downloadSpeed` | for this file only, smoothed over about a minute |
| `readyLine`, `langLine` | the sentences for "ready to watch" and the language |

`GET /api/admin/aria2-limits` has `slots`: `counted`, `notCounted`, `parkedLive`,
`nowExtra`.

## The engine's options

Always on: seeding-only torrents hold no place, a 64 MB write cache, resume files
saved every 10 s, no seeding once a file is complete. For a server with a fast line:

```json
"downloadEngine": { "listenPort": 51413, "peerSpeedTarget": "50M", "fileAllocation": "falloc" }
```

Open that port (TCP and UDP) in the firewall, so peers that cannot be called can
call in. `falloc` is instant on ext4 and xfs and shows a full disk at the start.
`"trackers": []` adds announce addresses. Engine options need a server restart.

Which drive a download lands on: [storage-drives.md](storage-drives.md).

## Saving a title to a device

Offline copies (the website and the phone app) are another machine: the server
prepares a file at the quality asked for (`/api/offline/options`, `prepare`,
`status`, `cancel`) and the device fetches it from `/offline/file/:id`, in parts,
carrying on after an interruption.

**"Save it to this device too", before the server has it.** A *wish*
(`src/media/offlinewish.js`, kept in `data/offline-wishes.json`) is one device's
request for a title that is still on its way: a film, an episode, every new episode
of a season, or of the whole show. When it lands, the server prepares the copy,
tells the device, and the device saves it by itself. The website and the phone app
both build on this, and older apps stay in use, so fields and states are only
added, never renamed.

| Route | |
| --- | --- |
| `GET /api/profiles/:id/offline-wishes?device=` | this device's wishes |
| `POST /api/profiles/:id/offline-wishes` | `{ deviceId, deviceName?, scope: "title" \| "season" \| "show", type, imdbId \| jobId, season?, episode?, title?, showTitle?, poster?, quality, hevc?, caps?, mc?, pushKey? }`; asking again updates the same wish |
| `DELETE …/offline-wishes/:wishId` | cancel, or dismiss a failed one |
| `POST …/offline-wishes/:wishId/saved` | the device has its copy; the wish ends |
| `GET /api/offline/wish-options` | the sizes to choose from before the file exists |

A wish is `waiting`, `ready` (save `libraryId` at `readyQuality`; `copy` says how
far the server's file is) or `failed` (`error` is the sentence to show). A season or
show wish stays `waiting` and makes one `title` wish per episode, with `parentId`.
Changes arrive as `offline_wish` and `offline_wish_removed` on the WebSocket. A
device asks for its wishes at start, when it comes back to the front and when the
socket reconnects. A save that fails keeps the wish `ready`; nothing is deleted
by itself.

## What leaves the disk

- **By itself**: only an episode Aurora fetched by itself, two days after its person
  finished it and went on (twelve hours when the drive is nearly full). It stays longer
  while somebody else is in the middle of it, somebody is up to eight episodes before it
  (its own person too, watching the show again) or a device is still to save it, and always
  when somebody asked for it by hand. Each person can switch this off ("Tidy up after me").
- **Never by itself**: films, whatever people asked for, and a show's first episode, so
  that the next person can begin.
- **When you say so**: Admin → Library → "Make room" offers what nobody watched for the
  number of days set there, films and episodes alike, the first ones included. Not the
  next eight episodes of a show somebody is watching, nor what a device is still to save.
