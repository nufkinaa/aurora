# Running Aurora

For whoever runs the server: keeping it up, its data and backups, how much it
can transcode, the reverse proxy, and the optional sign-in extras. The public
server's own set-up is in [nufurora.md](nufurora.md).

## Keeping it up

| Host | Do this once | Then |
| --- | --- | --- |
| Windows PC | `powershell -ExecutionPolicy Bypass -File deploy\windows\install-keeper-task.ps1` from an elevated PowerShell, stop the server that is running now, `Start-ScheduledTask Aurora` | It starts with Windows and restarts itself |
| Linux server | copy `deploy/linux/aurora.service` to `/etc/systemd/system/`, edit its three marked lines, `sudo systemctl daemon-reload && sudo systemctl enable --now aurora` | It starts at boot and restarts itself |
| Linux, without root | `bash deploy/linux/install-user.sh keeper`, stop the server that is running now, `systemctl --user start aurora` | The same, as a service of the account (`loginctl enable-linger` once, so that it starts at boot) |
| pm2 | `pm2 start ecosystem.config.js && pm2 save` | pm2 restarts it when it dies, but not when it hangs. After a change to `ecosystem.config.js`: `pm2 delete aurora` first, a restart keeps the old settings |
| Just trying it | `start-aurora.cmd`, or `node scripts/keeper.js` | It restarts itself, but not after a reboot |

`node server.js` on its own works and is **not supervised**: a crash lasts
until somebody starts it again. Admin → Server says when it could not restart.

**The keeper** (`scripts/keeper.js`, rules in `src/lib/keeper.js`) starts
`server.js` as its child and:

- restarts it when it dies, after a wait that doubles from 1 s to a minute;
- restarts it when it hangs: six checks of `GET /healthz` in a row, 10 s apart,
  without an answer in 5 s or with the event loop blocked for longer;
- after five crashes in ten minutes writes `GIVING UP`, sends one alert (ntfy or
  Telegram, when set up) and tries only every 15 minutes;
- holds the port open while the server restarts: whoever asks meanwhile waits for
  the new one instead of being turned away (not when the keeper itself is
  restarted, which an update of `src/lib/keeper.js` needs to take effect);
- keeps `data/server-stdout.log` and `data/server-stderr.log`, set aside at
  50 MB, two older copies kept;
- writes `data/keeper-state.json`, which the admin page reads.

Exit codes: `0` stopped on request, `3` the watchdog asked for a restart (memory,
see below, or the loop stuck), `75` "restart me now" (the admin
page), anything else is a crash.

**Restart and stop**

- Admin → Server → Restart: every store is saved, devices are told, and the
  server is back in a second or two. Refused when nothing supervises the
  server. If something of your own restarts the process (Docker, NSSM), set
  `AURORA_SUPERVISED=1`.
- In the Aurora folder: `node scripts/keeper.js --status`, `--restart`, `--stop`.
  Stopping the keeper stops Aurora.
- Linux: `sudo systemctl restart aurora`, `journalctl -u aurora -f`; without root
  `systemctl --user restart aurora`, `journalctl --user -u aurora -f`.

**Windows**: `-When Startup` on the installer starts Aurora before anyone signs
in, but then network drives are not available. "End" in Task Scheduler kills
the server at once; prefer `node scripts\keeper.js --stop`. Remove the task with
`deploy\windows\uninstall-keeper-task.ps1`.

**From pm2 to systemd**: `pm2 delete aurora && pm2 save --force` first, so two servers do
not fight over the port (`--force`: pm2 does not save an empty list otherwise, and would
start the old one at the next boot).

**pm2 started at boot** (`pm2 startup`): its service needs `OOMPolicy=continue` under
`[Service]` (`sudo systemctl edit pm2-<user>`; `aurora.service` has it). Otherwise
systemd stops pm2, and every film with it, when the kernel ends one ffmpeg because the
memory ran out.

**Timings** are `DEFAULTS` in `src/lib/keeper.js`; change them per run with
`node scripts/keeper.js --set probeFailures=12`.

**An outside monitor** can ask `GET /healthz` (no sign-in):
`{ ok, uptime, version, loop }`, or `503` while the server is stopping.

## Memory

What Aurora may use follows the machine, or the container's limit
(`src/lib/memlimits.js`). On 16 GB:

| Above | What happens |
| --- | --- |
| 1.3 GB | caches are let go, garbage is collected |
| 2.7 GB for half an hour | a restart once nobody has watched for ten minutes, at most twice a day |
| 6.7 GB, or the machine itself is running out | a restart at once |
| 7.7 GB | the supervisor's own limit (pm2's `max_memory_restart`) |

A week of figures and every restart with its reason: `data/watchdog.json`.

On Linux the C library's allocator needs three settings, or each of Node's ~45
threads keeps freed memory to itself. `ecosystem.config.js` and the keeper set
them; under anything else they must be in the environment before `node` starts:
`MALLOC_ARENA_MAX=2 MALLOC_MMAP_THRESHOLD_=131072 MALLOC_TRIM_THRESHOLD_=131072`.

The large caches are rows in `data/cache/cache.db`, with the last used ones in
memory (`src/lib/rowstore.js`). It may be deleted while the server is stopped.

## The household's data

Profiles, progress, lists, sign-ins and settings live in `data/`. Most are JSON
files; the ones that grow or are written while people watch are rows in
`data/aurora.db` (SQLite).

What protects them, without anyone doing anything:

- Every save is written to a temporary file, flushed and renamed, so a crash
  leaves the old version or the new one, never half a file.
- A film that is playing is kept at every report of its player, every 5 seconds
  (`data/watch-journal.json`): after a hard crash or a power cut it goes on about
  5 seconds earlier.
- Two last-good copies (`.good1`, `.good2`) sit beside every store that is not a cache.
- A daily verified backup in `data/backups`: 7 daily, 4 weekly, 3 monthly, and a
  test restore every week.
- A damaged file is repaired at start from the last-good copy or the newest backup,
  whichever is newer. The damaged one is kept as `<name>.corrupt-<time>`, and Admin →
  Server → Checks says what happened.

**Put the backups on a second disk**: `"backupMirrorDir": "D:\\aurora-backups"` in
`config.json` (or `AURORA_BACKUP_MIRROR_DIR`), then restart. Admin → Server →
Backups → *Copies on the other drives too* also keeps a copy on each library drive
(without the secrets of `config.json`, and without `.env`).

**Safe mode.** When `profiles.json`, `sessions.json` or `settings.json` cannot be
read and there is no copy and no backup, the server runs without writing that
file, and says so on every screen. Either put a good copy into `data/` with the
server stopped, or press *Start &lt;file&gt; fresh* on the Data safety card.

**Restoring**

```bash
node src/lib/backup.js list                    # what there is
node src/lib/backup.js drill                   # test a restore; touches nothing
node scripts/keeper.js --stop                  # the server must be stopped
node src/lib/backup.js restore-live newest     # or a snapshot's name
```

`restore-live` first saves the data as it is now, so it can be undone, and leaves
`config.json` and `.env` alone unless `--with-config` is given.

**Emptying one store on purpose**: stop Aurora, create an empty file
`data/<name>.json.start-empty`, start Aurora. (Deleting the file alone brings the
last-good copy back.)

**Moving to another machine**: stop both, copy `data/` without `data/cache/`, plus
`config.json` and `.env`.

### A large household's saves

`profiles.json` and every other JSON store over half a megabyte is made into text a few
milliseconds at a time, so that a star somebody gives holds nobody else up. The file is
the same as before, byte for byte. `AURORA_STORE_SLICES=0` in `.env`, then a restart,
makes it in one go again.

### SQLite

- The stores in it are `SQLITE_STORES` in `src/lib/jsonstore.js`. Everything else,
  `profiles.json`, `sessions.json` and `settings.json` included, stays JSON.
- It is Node's own `node:sqlite` (Node 22.13 or newer). Without it, or with
  `"sqlite": false` in `config.json`, every store is a JSON file.
- **Never copy `data/aurora.db` while the server runs.** `node
  scripts/sqlite-export.js --out <folder>` writes a clean copy as JSON at any time.
- **Before going back to a build older than 1.15.36**: stop Aurora and run `node
  scripts/sqlite-export.js`, which writes the JSON files that build reads.

## Load

**Many devices at once.** The server collects library changes into one message,
keeps finished Home and library answers for up to 30 s, and gives each client a
fair share of the heavy requests; past it the answer is `429` with `Retry-After`.

**What a client should do** in return (the website, the TV and the phone app do):

- on `library_updated`, refresh after a random 0.5-5 s (0-0.3 s when Home is on
  screen), once, however many messages came;
- one `/api/home` request at a time, with `If-None-Match`;
- on `429`, wait `Retry-After` plus a random 0-1.5 s, twice at most;
- reconnect the WebSocket with a doubling wait (1 s to 30 s) and jitter; after
  `server_restarting`, wait `retryInMs` plus 0-3 s.

**Background work gives way to people watching** (`src/media/cpuwork.js`).
Play-ready copies, phone copies, intro detection and subtitle OCR run at the
lowest priority on half the threads at most, never start while a viewer's stream
is being encoded, and are paused (Linux) or stopped when viewers' encoders fall
behind.

**How many encodes at once** is worked out (`src/media/encbudget.js`) and
shown in Admin → Server → Converting video: the machine is measured once, other
programs' share of the CPU is taken off, each encode is weighed by what it costs,
and viewers get 70 % of the machine and the free memory at most. When a request
does not fit, a lower quality is offered, then a wait of up to three seconds,
then `503` with `Retry-After`. To set a number yourself: *People at the same time* there.

**What the internet line carries** (`src/lib/linespeed.js`) is on Admin → Server →
Network: what goes out and comes in this moment, what the line can do, and how many
people it has room for: the measured upload less a fifth, divided by what this
library's own files take. *Measure now* takes about 20 seconds and up to 2 GB on a
very fast line (each way 8 seconds or 1 GB, whichever comes first), against
`speed.cloudflare.com`, with random bytes and nothing about the server. It also
measures by itself once a week, in the quiet hours (Library → Download rules), when
nobody has watched for ten minutes and nothing downloads; `AURORA_MEASURE=0` in the
environment turns that off. The results are in `data/linespeed.json`.

`GET /api/admin/health` has the counters under `load`.

## Behind a reverse proxy

The proxy holds the certificate. Its defaults can hurt streaming, so:

- no response buffering on `/stream/`, `/air/` and `/offline/file/`;
- `Range`, `If-Range` and the validators pass both ways;
- 120 s for the first byte (a segment that must be encoded can take 90 s), an hour
  for the WebSocket on `/`;
- idle upstream connections closed before 75 s, which is when Aurora closes them;
- never compress `video/*` or a `206`; no shared cache (answers are per person);
- request bodies up to 200 MB (restores and uploads);
- pass `X-Forwarded-For` and `X-Forwarded-Proto`, and pass
  `/.well-known/assetlinks.json` through (the Android app's links).

Caddy:

```
your.domain {
	encode zstd gzip
	request_body {
		max_size 200MB
	}
	reverse_proxy 127.0.0.1:4000 {
		flush_interval -1
		transport http {
			keepalive 60s
			keepalive_idle_conns 32
			dial_timeout 5s
			response_header_timeout 120s
		}
	}
}
```

`keepalive 60s`: Caddy's own is two minutes, longer than Aurora's 75 s, so a request could go
into a connection that Aurora is just closing.

**Caddy 2.11.6 and later closes a connection whose reader takes nothing for a minute.** A
paused film does that, and so does the TV app, which fills up and then reads nothing for
about a minute. From that version on, put this at the top of the Caddyfile (an older Caddy
refuses the line; `caddy version`). Take 2.11.7 or later, not 2.11.6 itself: that one also cut
answers that paused, and could crash on HTTP/2 (its release notes).

```
{
	servers {
		timeouts {
			write_idle 15m
		}
	}
}
```

nginx has the same minute under the name `send_timeout`:

```
upstream aurora { server 127.0.0.1:4000; keepalive 32; keepalive_timeout 60s; }
map $http_upgrade $connection_upgrade { default upgrade; '' ''; }
server {
    listen 443 ssl;
    http2 on;
    server_name your.domain;
    client_max_body_size 200m;
    send_timeout 15m;
    gzip on;
    gzip_types text/plain text/css application/javascript application/json image/svg+xml;
    gzip_proxied any;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    location ~ ^/(stream|air|offline/file)/ {
        proxy_pass http://aurora;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_max_temp_file_size 0;
        proxy_read_timeout 120s;
        gzip off;
    }
    location / {
        proxy_pass http://aurora;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 3600s;
    }
}
```

Before opening a server to the internet, set Admin → People → Signing in to
**Everybody signs in**: every page and stream then needs an account.

## Optional sign-in extras

**Continue with Google**: the four `GOOGLE_*` keys in `.env`; `.env.example` says
which client to create for what. The phone app uses the web client.

**Reset links by email** (off until all of this is there):

1. `config.json`:
   ```json
   "publicUrl": "https://your.domain",
   "passwordReset": { "email": {
     "enabled": true,
     "from": "Aurora <no-reply@your.domain>",
     "provider": "smtp",
     "smtp": { "host": "smtp.gmail.com", "port": 465, "user": "you@gmail.com" }
   } }
   ```
   With `"provider": "resend"` there is no `smtp` block.
2. `.env`: `AURORA_SMTP_PASSWORD` (for Gmail an app password, never the account's
   own) or `AURORA_MAIL_API_KEY` for Resend.
3. Restart. "Email me a link" then shows on the website, the phone and the TV.

Mail from your own domain needs its SPF and DKIM records. The link goes only to
the address already on the profile, works once, for 30 minutes.

## The apps' files

`public/aurora-tv.apk` and `public/aurora-phone.apk` are what `/install`,
`/download` and `/download/phone` hand out. Version, size and certificate are
read from the APK itself; `tv-version.json` and `phone-version.json` only add the
notes. `/.well-known/assetlinks.json` lets links to this server open in the phone
app; its fingerprint comes from the APK, or from `AURORA_PHONE_CERT_SHA256` when
set. Admin → Server → Apps shows what is published.

`tools/release.js` makes a release from end to end (`--dry-run` shows the steps).
