# Children mode

One switch on an account that shows only what fits a child's age, on every device
signed in to that account, until the passcode ends it. Other accounts in the house
are never touched.

## What it does

- **Turning it on** is one click: pick All ages, 7+, 12+ or 16+. The first time, the
  parent also chooses a passcode of 4 to 6 digits, which is remembered.
- **While it is on**, everything is filtered to that age: Home, search, title pages,
  lists, streams, subtitles, pictures and downloads. A title without a known rating
  is hidden, and the strictest rating any country gives a title counts. AI picks are
  off, and Settings keep only the basics: no downloads, no switching profile, no
  sign-out, no sign-in changes.
- **A younger age is free.** An older one, or leaving, takes the passcode. Wrong ones
  are limited to 5 per device in 15 minutes and 30 per account in a day.
- **Forgot the passcode?** The account's own password turns the mode off and clears it
  (on the website, its Google sign-in too). So can the admin. A child who knows the
  account's password can leave this way; that password is the parent's secret.

## How it works

- On the profile (`src/profiles.js`): `childMode: { maxAge, since }` while it is on, and
  `childPass`, the hashed passcode, kept when it goes off. Neither can be set through
  the plain profile update. `kidsOf(id)` is what every age check reads.
- The filtering is the server's (`src/lib/kids.js`), by account and not by device, so a
  device that missed the message is filtered all the same.
- Routes (`src/routes/profiles.js`): `GET` and `POST /api/profiles/:id/child-mode`
  (`{ maxAge, newPasscode? | passcode? }`), `POST …/off { passcode }`, `POST …/forgot
  { password | googleToken }`; for the admin `POST /api/admin/profiles/:id/child-mode`.
  Each change goes into the sign-in log, never with a secret.
- Devices follow live: a `child_mode` message on the socket, and the answer header
  `X-Aurora-Kids`. The browser that turned it on is locked to the account by the
  `aurora_kid` cookie. The clients' halves are `public/js/childmode.js` and
  `tv-native/src/childMode.ts`.
- While it is on, `src/routes/auth.js` refuses password changes, linking Google,
  signing other devices out and resets for that account.

## What is left of kids profiles

Kids profiles became accounts with Children mode on, once, at the first start of
1.15.33 (`migrateChildMode`; the old `profiles.json` was kept as
`data/profiles.pre-children-mode-<ms>.json`). Their passcode is a copy of the
household PIN.

**The household PIN** still opens grown-ups' profiles without a password on the
profile wall while someone is in Children mode. The admin page offers to remove it
once nothing depends on it.

Apps older than TV 5.9.5 and phone 1.1.5 see the account as a kids profile
(`kids: { maxAge }` in the public profile); their PIN screen (`/api/kids/exit`)
takes the account's passcode and lifts the lock on that device only.

Tests: `test/children-mode.test.js`, `test/ui/children-mode.test.js`,
`test/ui/kids.test.js`, and `child-mode.test.ts` in the apps.
