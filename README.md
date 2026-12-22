<h1 align="center">Aurora</h1>

<p align="center">
  <b>A private streaming service for one household.</b><br>
  One server at home turns your films and shows into an app for every phone, computer and Android TV in the house.
</p>

<p align="center">
  <a href="https://github.com/nufkinaa/aurora/actions/workflows/ci.yml"><img src="https://github.com/nufkinaa/aurora/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-38b26c" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A522.13-8b7bff" alt="Node 22.13 or newer">
</p>

<p align="center">
  <img src="docs/readme/aurora.webp" alt="Aurora on a computer and on a phone: a film with 31 minutes left and one Resume button, and a show's own page. The films are invented." width="100%">
</p>

## What it does

- **Opens where you stopped**, on every device. The next episode is ready before you finish this one.
- **Plays the original file** whenever the device can, with its HDR10+, Dolby Vision, Atmos or DTS, and converts only the part it can't. On a slow line the quality steps down before the picture stops, unless you chose Best.
- **Subtitles** in Hebrew, English and Russian, found by themselves. Skip intro. Who is in this scene.
- **One page per title**, whether you own it or not. Press Download and the best copy joins the library, for everyone; one that stalls is swapped for the next by itself.
- **Suggestions with a reason**, from what each person watched and liked, and help for a room that can't decide.
- **A profile each**: place, lists, taste, languages, and a children mode with an age limit.
- **Together**: watch parties across devices, and a phone as the TV's remote.
- **Away**: save a film or a season to a phone or a laptop.
- **Looks after itself**: an admin page that says what needs you, and what the server already fixed.

## Start

You need **Node.js 22.13 or newer**, **ffmpeg** (converting, subtitles, pictures) and **aria2** (downloads). **Python 3** with **Tesseract** is optional: it turns picture subtitles into text.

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
- The admin page is `/admin`. It stays closed until the password is set.
- A free [TMDB](https://www.themoviedb.org/settings/api) key adds age ratings, better search and better suggestions.
- To keep it running after a crash or a reboot, start it through its keeper: [docs/operations.md](docs/operations.md).

**On the other devices**, open `<server>/install`: it knows which device you hold and says what to press. The Android apps have their server's address built in, and the ones here look for the author's; to use them with yours, change one line and build them ([docs/apps.md](docs/apps.md)). The website works everywhere without that.

**Before you open it to the internet**: a new server is *Open*, so anyone who can reach it can watch. Set **Admin → People → Signing in** to *Everybody signs in* first ([SECURITY.md](SECURITY.md)), and put a proxy with a certificate in front ([how](docs/operations.md#behind-a-reverse-proxy)). Saving titles, notifications and the Home Screen app need HTTPS too.

## How it is built

```mermaid
flowchart LR
  W["Website<br/>plain ES modules"] <--> S
  T["Android TV and phone apps<br/>React Native"] <--> S
  S["Aurora server<br/>Node + Express"] --> F[("Your media folders")]
  S --> D[("data/<br/>SQLite + JSON")]
  S -->|"converts only when needed"| FF["ffmpeg"] --> F
  S -->|"downloads"| A["aria2"] --> F
  S -.-> M["Cinemeta, TMDB, TVMaze, Wikidata<br/>OpenSubtitles, Wizdom, Torrentio"]
```

| Folder | What is in it |
|---|---|
| `server.js`, `src/` | the server: `routes/` (the API), `media/` (library, playing, downloads, suggestions), `lib/` (sign-in, backups, health) |
| `public/` | the website and the admin page. No build step: edit and refresh |
| `tv-native/` | the Android TV and phone apps |
| `test/` | the tests ([how to run them](docs/testing.md)) |
| `tools/`, `scripts/`, `deploy/` | releases, measuring tools, the pictures above, and what starts the server |

Four runtime packages, no front-end framework.

**Guides**: [settings](docs/configuration.md), [running it](docs/operations.md), [the apps](docs/apps.md), [downloads](docs/downloads.md), [drives](docs/storage-drives.md), [children mode](docs/children-mode.md), [suggestions](docs/recommender.md), [usage numbers](docs/analytics.md), [Clipwave API](docs/clipwave-api.md), [nufurora.com](docs/nufurora.md), [logo](docs/brand/README.md). Want to help? [CONTRIBUTING.md](CONTRIBUTING.md).

## Limits

- One household, one server process, and as many conversions at once as the machine can take.
- It lives on Windows and Linux. macOS should work and is not tested.
- Apps for Android TV and Android phones. On an iPhone, an iPad or another TV, use the website.

## Legal

Aurora plays and organises media files. Its lookup uses the public Torrentio index, and streaming and downloading use BitTorrent. What you play or download with it, and whether that is lawful where you live, is your responsibility. The project hosts and indexes no content.

[MIT](LICENSE)
