# nufurora.com

The public server. How it runs, how it gets a new version, and the streaming
settings of the machine. General server matters are in
[operations.md](operations.md).

| | |
| --- | --- |
| Machine | a Linux server (Ubuntu 24.04, 8 cores, 16 GB, no GPU) with Node 22 |
| In front | Caddy: the certificate, HTTP/2 and HTTP/3 |
| Aurora | a git clone in `/home/elia/aurora` on `master`, kept alive by Aurora's keeper as the account's own systemd service `aurora` |
| Library drive | a 2 TB local block volume (ext4) mounted at `/mnt/storagespace` |
| Settings | `config.json` and `.env` in the Aurora folder |

It is used by real people all day. Check that nobody is watching (Admin →
Home) before a restart.

## A new version by hand

```bash
cd ~/aurora
git fetch --tags origin
git merge --ff-only server-<version>-stable     # or: git pull --ff-only
npm install --omit=dev                          # only when package-lock.json changed
git checkout -- package-lock.json               # npm wrote it anew; git would refuse the next version
systemctl --user restart aurora
curl -s http://127.0.0.1:4000/healthz           # ok, with the new version
```

Not `npm ci` while Aurora runs: it empties `node_modules` first.

To go back: `git reset --hard server-<old version>-stable`, `systemctl --user restart aurora`.
Going back past 1.15.36 needs the SQLite export first
([operations.md](operations.md#sqlite)).

## Automatic updates

`scripts/nufurora/update.sh`, run every ten minutes by a systemd timer:

1. fetches, and picks the newest `server-<version>-stable` tag;
2. waits while anyone is watching or paused;
3. moves the folder forward, installs packages only when the lockfile changed,
   and restarts Aurora (keeper, systemd or pm2, whichever runs it);
4. waits up to five minutes for `/healthz` to answer with the new version; if it
   does not, goes back to the old one and skips that release.

It refuses to touch a folder with local commits or files changed by hand, and
needs the admin password to see who is watching (read from `.env` or
`config.json`, sent only to `127.0.0.1`).

**Install, without root** (the account's own systemd; what nufurora.com uses)

```bash
bash deploy/linux/install-user.sh updates            # on; every ten minutes
systemctl --user disable --now aurora-update.timer   # pause
systemctl --user start aurora-update.service         # one run now
```

**Install, for the whole machine**

```bash
sudo cp deploy/linux/aurora-update.service deploy/linux/aurora-update.timer /etc/systemd/system/
sudoedit /etc/systemd/system/aurora-update.service   # User=, WorkingDirectory=, ExecStart=, PATH
sudo systemctl daemon-reload
DRY_RUN=1 bash scripts/nufurora/update.sh            # says what it would do; changes nothing
sudo systemctl enable --now aurora-update.timer
```

Settings (all optional, listed in `scripts/nufurora/update.conf.example`) go in
`/etc/aurora-update.conf`: for example `MODE=master` to follow every commit, or
`ALERT_CMD` to be told about a rollback. When systemd runs `server.js` directly,
the updater needs this sudoers line:

```
aurora ALL=(root) NOPASSWD: /usr/bin/systemctl restart aurora, /bin/systemctl restart aurora
```

**Day to day**

```bash
tail -f data/auto-update.log                         # what it did (UTC)
sudo systemctl start aurora-update.service           # one run now
sudo systemctl disable --now aurora-update.timer     # pause
```

Exit codes: `0` nothing to do, put off, or updated; `1` refused, nothing changed;
`2` the new version failed and was rolled back; `3` a person must look; `4` a
set-up problem. To try a failed release again, delete the `bad_target=` line from
`data/auto-update.state`.

## Network for streaming

Admin → Server → Network. On a long line that loses a little
data, Linux's usual way of sending (CUBIC) slows down after every loss; BBR keeps
the line full. The section shows which is on, how much is sent twice (above about
0.3 % BBR matters a lot), and whether this browser came over HTTP/2 or HTTP/3.

| Button | What it does |
| --- | --- |
| Turn on BBR | BBR with the `fq` queue, no slow start after a pause, at most 1 MB waiting in a connection, larger UDP buffers. Kept after a reboot. Films already playing switch when they next connect. |
| Undo | puts back the values from before |
| Use HTTP/2 for video | tells Caddy not to offer HTTP/3, whose own sending BBR does not steer. The Caddyfile is checked first and put back if the reload fails. |
| Back to HTTP/3 | takes that block out again |

**At most 1 MB waiting in a connection** (`net.ipv4.tcp_notsent_lowat`). A browser asks for
everything over one HTTP/2 connection. While a film loads, the kernel takes up to 4 MB of it
into that connection, and a jump in the film waits until all of it is through. With 72 ms
between server and person, the jump's first byte:

| Line | without the limit | with it | 128 kB and a 16 MB socket |
| --- | --- | --- | --- |
| 8 Mbit/s | 2.5 s | 1.0 s | 0.22 s |
| 20 Mbit/s | 1.6 s | 0.31 s | 0.13 s |
| 50 Mbit/s | 0.56 s | 0.23 s | 0.10 s |
| 100 Mbit/s | 0.32 s | 0.14 s | 0.09 s |
| 200 Mbit/s | 0.15 s | 0.15 s | 0.08 s |

Why not 128 kB: on 200 Mbit/s with 1 % lost a film then came at 133 instead of 147 Mbit/s, and
with bigger sockets to make up for that two films side by side ran closer to empty. With 1 MB two
films side by side stay as full as before. One film alone, loading as fast as it can, comes up to
1 % slower (147 to 146 Mbit/s there; on 1 Gbit/s 377 to 376, and on one of four machines 350 to
334), and the server works up to 4 % more per GB. Measured with `tools/front-door/line.js`, not on
this server.

It came with the helper's version 2: after an update from version 1, install the helper once
more and press the button once more. To take out the limit and keep the rest:

```bash
sudo sysctl -w net.ipv4.tcp_notsent_lowat=4294967295
sudo sed -i '/tcp_notsent_lowat/d' /etc/sysctl.d/90-aurora-streaming.conf
```

(The section then offers the button again.)

**The Caddyfile** should have `keepalive 60s` and, from Caddy 2.11.6 on, `write_idle 15m`:
[operations.md](operations.md#behind-a-reverse-proxy). `caddy version` says which it is.

Aurora never runs as root: the buttons go through one root-owned helper that
takes a single word (`status`, `apply`, `undo`, `caddy-h2`, `caddy-h3`). The
section shows the line to paste once over SSH to install it, and says when a
newer Aurora brings a newer helper. By hand:

```bash
sudo /usr/local/sbin/aurora-net-helper status
```

To remove it: `caddy-h3`, then `undo`, then delete
`/usr/local/sbin/aurora-net-helper` and `/etc/sudoers.d/aurora-net`.

HTTP/3 needs UDP 443 open in the firewall. Browsers that cannot use it fall back
by themselves; the TV and phone apps use HTTP/2.

## Knowing when it is down

A monitor outside has to look. Point one (UptimeRobot, Better Stack) at
`https://nufurora.com/healthz` as a keyword check for `"ok":true`, every few
minutes, alerting after two failures so that a restart does not. Do not point it
at `/` or `/api/`.

The other way round, `"healthPingUrl"` in `config.json` makes Aurora call an
address every five minutes (Healthchecks.io), which alerts when the calls stop.
