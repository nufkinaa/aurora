# Settings

Machine settings are in `config.json`, secrets in `.env`. Both are read once at start and are never committed. Everyday settings (sign-in mode, downloads at once, drives, encoding, backups) are in the admin panel instead.

An unknown key or a bad value never stops the server: it uses the default and says so in the log and under Admin → Server → Health.

## `config.json`

| Key | Default | What it does |
|---|---|---|
| `port` | `4000` | HTTP port |
| `libraries.movies`, `libraries.shows` | none | lists of folders to scan. Downloads land in the first of each |
| `adminName` | `"the admin"` | what the app calls whoever runs the server |
| `scanIntervalMinutes` | `10` (20 on a small machine) | how often the folders are rescanned |
| `authMode` | `"open"` | sign-in mode on a fresh server: `open`, `transition` or `closed`. The admin panel's choice wins once made |
| `publicUrl` | none | the site's address, used in links sent by email |
| `passwordReset` | off | reset links by email: see [operations.md](operations.md#optional-sign-in-extras) |
| `trustProxy` | this machine only | addresses of reverse proxies whose `X-Forwarded-For` is believed |

**Downloads** ([downloads.md](downloads.md))

| Key | Default | What it does |
|---|---|---|
| `torrents` | `true` | `false` turns downloads and torrent streaming off |
| `downloadMinFreePercent` | `10` | downloads start by themselves while the drive keeps this much free; below it they wait for the admin. `0` never asks |
| `downloadRace` | on | tries a second copy of the same quality beside a slow one. `false` turns it off |
| `downloadHealth`, `downloadPriority`, `overnight` | built in | change single rules, by the names in `src/media/dlhealth.js`, `dlprio.js`, `overnightplan.js` |
| `downloadEngine` | built in | aria2's own options: `listenPort`, `dht`, `trackers`, `diskCache` and others in `src/media/aria2.js` |
| `aria2Path`, `aria2Port` | found, `6801` | where `aria2c` is, and the local port Aurora talks to it on |
| `torrentUploadKBps` | `-1` (no cap) | upload cap of torrent streaming |
| `prewarmStreams` | `true` | get the recommended source ready when a list of sources opens |

**Playing and pictures**

| Key | Default | What it does |
|---|---|---|
| `hwEncode` | `"auto"` | use the graphics card for encoding: `auto`, `on` or `off` |
| `hwEncodeSessions` | measured | how many encodes at once on the card |
| `jitCacheGB` | `20` | disk kept for prepared stream segments |
| `preconvert` | `true` | make play-ready copies of files that browsers cannot play, while nobody needs the machine |
| `offlineCacheGb` | `8` | disk kept for copies made for saving to a phone |
| `serveFaststart` | `true` | serve an MP4 with its index moved to the front (the file itself is not changed) |
| `imgAvif` | `true` | AVIF pictures for browsers that ask for them |
| `autoOcrSubtitles` | `true` | turn picture subtitles into text (needs Python 3 and Tesseract) |
| `skipDatabases` | `true` | ask SkipDB and TheIntroDB for intro and credits times Aurora did not find itself |
| `onlineMetadata` | `true` | fetch synopses, ratings and artwork |
| `tvPlayer`, `tvRender` | none | tuning handed to the TV app (`src/lib/tvtuning.js`) |

**AI** (all off without `OPENROUTER_API_KEY`)

| Key | Default | What it does |
|---|---|---|
| `aiModel` | `anthropic/claude-haiku-5.5` | the OpenRouter model for picks and subtitles |
| `aiFallbackModels` | one Gemini model | tried when it does not answer. `[]` for none |
| `aiProviders` | `["google-vertex", "azure"]` | which hosts to use first |
| `subtitleAi` | on | Hebrew subtitles translated for titles that have none. `{ "enabled": false }` turns it off; budgets are in `src/media/subai.js` |

**Looking after itself** ([operations.md](operations.md))

| Key | Default | What it does |
|---|---|---|
| `notifications.ntfy.topic` | none | an [ntfy](https://ntfy.sh) topic for the admin's alerts. Treat it like a password |
| `notifications.telegram` | none | `{ "botToken", "chatId" }` for the same alerts |
| `backups` | `true` | the daily backup |
| `backupDir`, `backupMirrorDir` | `data/backups`, none | where it goes, and a second place. Put the second on another disk |
| `backupKeep` | 7 daily, 4 weekly, 3 monthly | how many are kept |
| `health` | on | alert thresholds (`diskWarnGb`, `backupMaxAgeHours` …), or `false` for no alerts |
| `healthPingUrl` | none | an address called every five minutes; a service there alerts when the calls stop |
| `healer` | on | `{ "autoRepair": false }` for no automatic repairs, `{ "off": ["rescan"] }` for single ones, `{ "ai": true }` to have new errors explained |
| `rateLimits` | `"enforce"` | per-device limits on the costly requests: `enforce`, `log` or `off` |
| `powerProfile` | `"auto"` | `low` trims background work on a small machine; `normal` never does |
| `diskTypes` | asked of the system | `{ "<folder>": "hdd" \| "ssd" \| "network" }` when the system gets it wrong |
| `sqlite` | `true` | `false` keeps every store a JSON file |
| `pushContact`, `pushHosts` | none | the contact for Web Push services, and extra push hosts to allow |
| `phoneCertSha256` | read from the APK | the phone app's signing certificate, for opening links in the app |
| `http`, `ws`, `upstream` | built in | server time-outs, socket limits, limits per outside service |

## `.env`

| Variable | What it does |
|---|---|
| `AURORA_ADMIN_PASSWORD` | unlocks `/admin`. Without it the admin panel stays closed |
| `TMDB_API_KEY` | free. Age ratings (Children mode needs them), better search and recommendations, original languages, franchises |
| `OPENROUTER_API_KEY` | the AI picks and AI subtitles |
| `GOOGLE_WEB_CLIENT_ID`, `GOOGLE_WEB_CLIENT_SECRET` | "Continue with Google" on the website and the phone |
| `GOOGLE_TV_CLIENT_ID`, `GOOGLE_TV_CLIENT_SECRET` | the same on the TV, with a code |
| `AURORA_SMTP_PASSWORD` or `AURORA_MAIL_API_KEY` | the mail account for reset links |

Real environment variables win over `.env`. `start-aurora.cmd` also reads `AURORA_NODE`, a specific `node.exe` to use.
