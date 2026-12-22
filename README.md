<h1 align="center">Aurora</h1>

<p align="center">
  <b>A private streaming service for one household.</b><br>
  One Node server turns your films and shows into an app for every browser, phone and Android TV in the house.
</p>

<p align="center">
  <a href="https://github.com/nufkinaa/aurora/actions/workflows/ci.yml"><img src="https://github.com/nufkinaa/aurora/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-38b26c" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522-8b7bff" alt="Node 22 or newer">
</p>

<p align="center">
  <img src="docs/readme/hero.webp" alt="Aurora's home screen on an Android TV, with the phone web app beside it" width="100%">
</p>

Aurora is a server you run at home, a website that can be installed on a phone, an Android TV app and an Android phone app. It plays the files you own, finds the ones you don't, and looks after itself.

## What it does

**Watch**
- Plays the original video whenever the device can, and only converts it when it can't. On a slow line the quality steps down before the picture stops, and back up when there is room.
- Skip intro, skip recap, and Up next when the credits start.
- Subtitles in Hebrew, English and Russian found automatically, with a timing fix in the player.
- X-Ray: who is in this film or episode, and what else they made.
- Watch parties across phones, browsers and TVs, and a phone as the TV's remote.

**Find**
- Your library and the full catalogue in one place: one page per title, whether you own it or not.
- Recommendations from what each person watched and liked, with the reason. An optional AI answers "something light with a heist in it".
- Franchises in order, a calendar of new episodes, and Pick together for a room that can't decide.

**Download**
- One press on something you don't have downloads the best copy into the library, for everyone. A copy that stalls is swapped for the next one by itself.
- The next episode is ready before you finish this one, and followed shows download as they air.
- Save a film or an episode to a phone or a laptop for a trip.

**Household**
- A profile each: progress, lists, taste and languages, on every device. Children mode with an age limit.
- Open on a home network, or closed with real sign-in (password, Google, or a code for the TV).
- An admin panel that says what needs you, who is watching, and what the server did about its own problems.

<p align="center">
  <img src="docs/readme/tour-watch.webp" alt="Four TV screens: a film's page, a show's episodes, X-Ray for an episode, and the player" width="100%"><br>
  <sub>On the TV: a film's page, episodes, X-Ray and the player</sub>
</p>

<p align="center">
  <img src="docs/readme/tour-download.webp" alt="The list of copies for a film, and a film page showing its download" width="100%"><br>
  <sub>Choosing a copy, and a film on its way into the library</sub>
</p>

## Start

You need **Node.js 22.13 or newer**. Recommended: **ffmpeg** (converting, subtitles, pictures) and **aria2** (downloads). Optional: **Python 3** with **Tesseract** (turns picture subtitles into text).

```bash
# Windows:        winget install Gyan.FFmpeg ; winget install aria2.aria2   (then open a new terminal)
# Debian/Ubuntu:  sudo apt install ffmpeg aria2
git clone https://github.com/nufkinaa/aurora.git
cd aurora
npm install
cp config.example.json config.json    # point it at your folders
cp .env.example .env                  # set AURORA_ADMIN_PASSWORD
npm start                             # http://localhost:4000
```

- Films: one folder per film (`Movies/Arrival/Arrival.mkv`). Shows: `Shows/Name/Name S01E02.mkv`. Empty folders are fine to start with.
- The admin panel is at `/admin`. It stays closed until the password is set; there is no default one.
- A free [TMDB](https://www.themoviedb.org/settings/api) key adds age ratings, better search and better recommendations. Every setting is in [docs/configuration.md](docs/configuration.md).

To keep it running after a crash or a reboot, start it through its keeper: [docs/operations.md](docs/operations.md).

### On the other devices

- **Phones and computers**: open the server's address. Installing to the Home Screen, saving titles and notifications need HTTPS, so put a proxy with a certificate in front ([how](docs/operations.md#behind-a-reverse-proxy)).
- **Android TV**: open `<server>/download` in the TV's browser or the Downloader app. **Android phone**: `<server>/download/phone`.
- The apps have their server's address built in, and the ones in this repository look for the author's. To use them with yours, change one line and build them: [docs/apps.md](docs/apps.md). The website works everywhere without that.

### Before you open it to the internet

A new server is *Open*: anyone who can reach it can browse and watch. Set **Admin → People → Signing in** to *Everybody signs in* first. See [SECURITY.md](SECURITY.md).

## How it is built

```mermaid
flowchart LR
  W["Website<br/>plain ES modules"] <--> S
  T["Android TV and phone apps<br/>React Native"] <--> S
  S["Aurora server<br/>Node + Express"] --> F[("Your media folders")]
  S --> D[("data/<br/>SQLite + JSON")]
  S -->|"convert only when needed"| FF["ffmpeg"] --> F
  S -->|"downloads"| A["aria2"] --> F
  S -.-> M["Cinemeta, TMDB, TVMaze, Wikidata<br/>OpenSubtitles, Wizdom, Torrentio"]
```

| Folder | What is in it |
|---|---|
| `server.js`, `src/` | the server: `routes/` (the API), `media/` (library, playing, downloads, recommendations), `lib/` (sign-in, backups, health) |
| `public/` | the website and the admin panel. No build step: edit and refresh |
| `tv-native/` | the Android TV and phone apps |
| `test/` | the tests: [docs/testing.md](docs/testing.md) |
| `tools/`, `scripts/`, `deploy/` | releases, CI, measuring tools, and what starts the server |
| `docs/` | guides, below |

Four runtime packages (`express`, `compression`, `ws`, `webtorrent`), no front-end framework.

**Guides**: [settings](docs/configuration.md) · [running it](docs/operations.md) · [the apps](docs/apps.md) · [nufurora.com](docs/nufurora.md) · [downloads](docs/downloads.md) · [drives](docs/storage-drives.md) · [children mode](docs/children-mode.md) · [recommendations](docs/recommender.md) · [usage stats](docs/analytics.md) · [Clipwave API](docs/clipwave-api.md) · [logo](docs/brand/README.md)

Want to help? [CONTRIBUTING.md](CONTRIBUTING.md).

## Limits

- Made for one household: one server process, and as many conversions at once as the machine can take.
- Lived on with Windows and Linux. macOS should work and is not tested.
- There is an app for Android TV and for Android phones. On iPhone, iPad and other TVs, use the website.
- No HTTPS of its own.

## Legal

Aurora is a player and organiser for media files. Its source lookup uses the public Torrentio index, and streaming and downloading use BitTorrent. What you stream or download with it, and whether that is lawful where you live, is your responsibility. The project hosts and indexes no content.

[MIT](LICENSE)
