# Storage drives

Aurora can spread its library over several drives. The code is
`src/lib/drives/`; the admin's side is Admin → Library → Drives, one screen per
drive with its space, Aurora's share, a speed score and its buttons.

**Which drives show.** Linux: real file systems and network shares from the mount
list, without the system's own mounts. Windows: fixed, removable and network
drive letters. A drive is *in use* when a library folder is on it.

## The buttons

- **Use this drive too** checks that the drive answers and can be written, makes
  `Aurora/Movies` and `Aurora/Shows` on it, adds them to `config.json` (a copy of
  the file is kept) and to the running server. Nothing already on it is touched.
- **Stop using for new downloads** leaves what is there, and it plays.
- **Stop using this drive** can move its titles to the other drives first, one at
  a time and never while one is playing. It survives restarts. On a drive that is
  gone for good, its titles leave the library and nothing on it is deleted.
- **Test again** measures the speed again. The test runs in a child process with a
  time limit and never while somebody watches.

## Where a new download lands

`rules.js` `pick`, decided when the job starts:

1. only drives that take new downloads and are answering;
2. an episode goes where its show already is, when that drive has room;
3. otherwise the roomiest; between drives about as roomy, the fastest. *Room*
   means that 10 % of the drive or 50 GB, whichever is smaller, stays free;
4. with no room anywhere, the download waits for the admin.

Staging stays on the local disk.

**Keep the fast drive for new and 4K titles** (on by default, with two or more
drives when one is clearly faster): top-quality 4K, what someone is about to watch
and a person's own request go to the fast drive. When its room above the reserve
falls under 15 %, titles nobody played for 60 days move to the roomiest slower
drive until it is back at 20 %. Never moved: what is playing, on a list, being
watched, or downloading.

A move copies under a hidden name at the lowest priority, checks every file, then
renames, then deletes the original (what landed in its folder meanwhile stays and
moves next). It pauses while someone watches from either drive. A title that cannot
be copied is tried again a day later; the others go on. A title keeps its id and its
date, so progress and lists follow it.

## The score

A local disk gets 0-100 from sequential reads and writes, small random reads and
latency. A network drive is judged by whether the house can watch from it: four
readers together, 30 % kept back, counted at 1.5 MB/s for a 1080p copy and
10 MB/s for a 4K one, and shown as "about N 1080p and M 4K streams at once".

## A network drive that stops answering

A share mounted *hard* makes every file call wait for ever, and a few of those
would freeze the whole server. So:

- every look at a network drive happens in a child process with a deadline; each
  drive in use is checked every 15 s;
- while it is down its titles stay listed and answer `503` with a plain sentence
  at once, other titles keep playing, the scanner leaves it alone, and new
  downloads go elsewhere;
- the admin is told once when it goes and once when it is back, and everything
  resumes by itself;
- the server runs with 16 file threads (`UV_THREADPOOL_SIZE`, set by the keeper,
  the systemd unit and `ecosystem.config.js`).

**The `/etc/fstab` options that fit Aurora** for an NFS share:

```
_netdev,nofail,x-systemd.mount-timeout=30s,soft,timeo=100,retrans=2,rsize=1048576,wsize=1048576,nconnect=4
```

`nofail` lets the machine boot when the storage is down; `soft` makes a call give
up after about 30 s. Aurora only puts whole files in place, so a failed write is
never taken for a film. Remove a share's line before the share is cancelled, or
the server can hang at boot.

**Tune this network drive** (Linux, NFS) writes those options from the admin,
measures before and after, and can put the old line back. It goes through a root
helper, `scripts/nufurora/aurora-mount-helper`, that knows only this one change;
the card shows the two lines to install it once. To remove it:
`/etc/sudoers.d/aurora-mount`, `/usr/local/sbin/aurora-mount-helper` and
`/var/lib/aurora-mount-helper/`.

State is in `data/drives.json`. For tests, `AURORA_DRIVES_EXTRA` makes folders
count as drives, `AURORA_DRIVES_FAKE_HANG` makes one never answer.
