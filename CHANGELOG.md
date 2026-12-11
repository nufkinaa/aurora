# Changelog

Shown inside the app under Preferences → What's new. Newest first; one
"## version — date" heading per release, plain bullets under it.

## 1.15.55 — 2026-12-11 (TV 5.9.17, phone 1.1.14)

- **One clean look** (website, TV, phone). elia: "can we make the btns the same across everything… that grey fade, it should be transparent + blur… the pill container on top of the seasons, why it's there?… also in the nav the pill inside a pill". Website: every button, chip, filter and the search field wear the top bar's clear glass (no grey), in three sizes (48 / 40 / 34 px) and one weight; a main button that cannot be pressed yet is an unlit key. Tabs are words with one small lit mark (the top bar and a phone's tab bar, a show's seasons, the Calendar's and the Household's switches); filters keep a violet capsule; a title's score, year, length and genres are words, FILM / SERIES a label.
- Website, a title's page: one main button, three labelled actions (Save to this device, My List, Trailer) and a More menu in place of up to eleven equal buttons; "Save episodes" and "Play an episode" in place of "Choose episodes" / "Choose episode".
- Website: one layout for every dialog (title and a close button, the body scrolls, the buttons stay in view at the bottom right; a bottom sheet on a phone); the profile menu has icons and groups; content fades out under the floating bar; one empty page everywhere; words on the sky read (page sub-lines went from about 1.5:1 to 5:1 and more); every control answers a finger in 40 px; hover only under a mouse, a press on every button.
- Fixed: the player's settings, scrolled down, showed the menu's edge riding up through the list; the remote's "No TV is on" and the taste list's Done stood off-centre; the Calendar's Month / List switch moved between views; a phone's download rows wrapped their buttons unevenly; Sign out could fall off a short window.
- TV 5.9.17: a film's actions on one row, one pair of sheet buttons and one danger look, "Problem with this copy?" reasons no longer cut off, the focused Settings row inside the safe area, readable small text, the player menus' focused row in white, no tray around the chips on the AI and Pick together pages, "Try again" / "Back" / "Close" written one way.
- Phone 1.1.14: the app as the twin of the phone website (material, sizes, tabs as words, one sheet layout, one empty page, the new words); Back on a tab goes Home first; the tab bar lights More on pages reached through it.

## 1.15.54 — 2026-12-09 (TV 5.9.16)

- TV: nothing focused is cut off any more (seen in the Mi TV pictures of 5.9.15): on Sources the row under "In your library" was sliced through its words (a focused row now brings the row above it whole to the top); on Search the first poster lost its left edge and ring; the Cancel question's "Keep going" lost its sides (full-width rows scale 1 %).

## 1.15.53 — 2026-12-09 (TV 5.9.15, phone 1.1.13)

- **Format badges on every source** (website, TV, phone): Dolby Vision, HDR10+, HDR10, HLG (picture, gold) and Dolby Atmos, DTS:X, DTS-HD MA, DTS-HD, TrueHD, DTS, Dolby Digital+, Dolby Digital (sound, blue), read off the release name on the server (src/media/formats.js, `formats` on each source; cached lists recompute). The row's words drop what the badges already say. Text only, no logos.

## 1.15.52 — 2026-12-03 (TV 5.9.14)

- TV: the Wrapped key stays on Home's hero row when a trailer adds Unmute (5.9.13 wrapped it to a second line the remote's RIGHT never reached; found on the Mi TV before nufurora).

## 1.15.51 — 2026-12-02 (TV 5.9.13, phone 1.1.12)

Aurora Wrapped 2026 (design: docs/play/wrapped.md; pictures: docs/play/shots/wrapped-2026/).

- **A living sky.** Painted aurora curtains per chapter, stars that pan, numbers that land with a ring and sparks, pieces carried from one chapter to the next (website); a light baked sky with a cross-fade per chapter on the TV and the phone. Reduced motion keeps the still picture.
- **Your place on the household leaderboard** for hours watched: only your own place, the field size and nameless gaps ("#3 of 9 on this Aurora", "41 minutes behind #2"); children's accounts and anyone under an hour are left out; ranked on the server, cached five minutes. The share picture carries it only when it flatters (top three or top quarter).
- **New:** a loyalty card (a star per night), the Aurora Awards (binge of the year, the one you abandoned, rewatches, earliest and latest starts, and more), each only when true. Children's accounts get the kind versions.
- **A Wrapped shortcut on Home** (website, TV, phone) until 2027-01-01 00:00 Israel time; on the website it can be put away per profile.
- On the TV, OK now pauses the story (left and right step through it).

## 1.15.50 — 2026-11-29 (TV 5.9.12)

Streaming round 3 ("only improve, never regress; never sacrifice sound"), Aurora's AI moved to Claude Haiku 5.5, and Let Aurora pick. Reports: docs/qa/streaming-round-3/web.md and tv.md.

- **Let Aurora pick (Pick together, web + TV + phone).** Every seat gives its vibe right now (up to three chips; a short line on web and phone); Aurora picks about three titles for the room from everyone's taste, with a line on who each suits. Picks come from the same pool as a swipe deck (never dealt before, nothing anyone has probably seen, the room's kids limit checked in code); names never leave the server. If the AI fails the room gets Aurora's own picks with a plain note.
- **AI on Claude Haiku 5.5** (OpenRouter retires google/gemini-2.5-flash on 2026-12-01). One shared helper (src/lib/llm.js): prompt caching on the fixed instructions and the viewer's taste, strict JSON answers, a fallback model, no sampling settings. The AI tab now knows the asker's taste and never suggests what they have seen; Hebrew AI subtitles see the whole film for context and spell names once per film (about $0.05 a film instead of $0.13). A healer check warns in the admin before OpenRouter retires the configured model.
- **TV: jumps land on a nearby keyframe** (a deep seek in a long-GOP film 1.21 s → 0.29 s); a D-pad tap inside what is loaded jumps at once (0.96 s → 0.14 s).
- **TV: a Wi-Fi freeze recovers in seconds** (body timeout 20 → 8 s; a 25 s freeze at 6 Mbit/s: 7.6–8.0 s stalled → 0); the real buffer level drives the start and stall rules; a quick start when the line fills fast (H.264 at 8 Mbit/s 2.01 → 1.56 s).
- **TV: very high-quality films no longer crash the app** (a 40 Mbit/s film ran out of memory twice in three plays; the buffer is now capped to the app's memory).
- **Website: far seeks fetch only what they need** (hls.js patch: 3 Mbit/s far seeks 11.4 → 4.0 s, freezing per play about 40 → 16 s) and a seek back cancels the old spot's segment.
- **Sound is never sacrificed:** 5.1 stays 5.1 through the copy and the encoded rungs when the device decodes it and the line has room; every encoded stream's sound is at least 192k (elia's call; it costs 3 more encodes per play for an HEVC film on an 8 Mbit/s line). iPhone stays stereo until a real-device check.
- Progress saves that fail are retried (TV 2 s and 8 s; web 5 s).

## 1.15.49 — 2026-11-29 (TV 5.9.11)

Streaming round 2: measured against what Netflix and the big services aim for, then the gaps closed without any more encoding (encoder starts went down or stayed level in every case; the sound stays AAC 192k). Reports: docs/qa/streaming-round-2/web.md and tv.md.

- **Website: a skip that needs nothing new lands at once.** A skip or a timeline click inside what is already loaded: 0.27–0.40 s → 0.01–0.16 s.
- **Website: a connection that goes silent is asked again in seconds.** A router restart or a network change used to freeze the picture 41–57 s and step down onto an encode; now the load is asked again on the same quality (8 Mbit/s: 40.9 s frozen → 0, encoder starts 8 → 0). A file played as itself whose bytes stop is reopened at the same spot (15 s → 1.8 s frozen, encoder starts 10 → 0), and the player's emergency step-down waits while bytes have stopped. A 20 s Wi-Fi drop: 7.3 s frozen → 3.3 s, and back online the stream asks again at once.
- **TV: resume lands on a keyframe** inside its usual few-seconds leeway, so the picture comes at once (warm resume 1.6–2.0 s → 1.2–1.3 s). The server answers the keyframe times (GET /api/tv/keyframes/:id, read from the file's own index).
- **TV: skips from the phone remote** skip the 450 ms wait (0.8 s → 0.4 s); a start from the Google TV home row is 0.3 s quicker; the next episode warms up while Up next shows.
- The website's "seek hold" (fewer encodes after a far seek, but far seeks 3.6–5.5 s → 6–8.4 s) is built and OFF; localStorage aurora-seek-hold=1 turns it on, waiting for elia's call.

## 1.15.48 — 2026-11-28 (TV 5.9.10)

- **TV: a film with a damaged spot keeps playing.** When a file played as itself fails at the same spot twice (damaged bytes in the file, such as a missing download piece), the TV now moves to the server's copy of the picture (no encode) right away. A file that keeps failing also tries the copy before the full encode. On the Mi TV with the damaged 2.5-hour film: 34 s stalled and an encoder start before, 19 s and none after.
- The TV's earlier "LAN" stalls (resume, H.264) were the test PC's ~2 Mbit/s Wi-Fi link to the TV, not the app: from a fast source every case played its first minute with no stall, 3 of 3. docs/qa/streaming-efficiency/REPORT.md has the correction.

## 1.15.47 — 2026-11-28

- **Fewer stops on a slow or busy line (website).** A film the browser can play as its file now opens as the same picture sent as a stream when the line isn't known to be fast enough for the film's busiest scenes. The browser then keeps about 100 s ahead instead of a few seconds. Nothing extra is encoded: the picture is copied as it is, and the sound stays 192k.
- **Quality ladder judged by the average once the buffer is deep.** With 30 s or more in hand, a rung is chosen by what it carries on average, not by its single busiest segment. On the test rig an 8 Mbit/s line now stays on the film's own 1080p instead of a 720p encode, and 5 encoder starts became 0.
- **Two freezes fixed.** A stream the server refuses after it has started now goes back the way it came once, instead of a frozen spinner until the error card. A 4K film with a damaged spot in its index no longer freezes when the player moves to a lighter version there.
- **A failing encode isn't restarted over and over.** Every playlist poll used to restart it: 36–47 starts in 150 s on a damaged file. Now only a viewer's seek tries it once more, and after two failures that spot is refused for 10 minutes.
- **Honest copy rate.** The copy's declared bitrate no longer counts the file's own audio tracks, which it replaces, so a line just above the film's rate keeps the film's own picture.
- **TV start buffer 1 s → 2.5 s** (server setting, no new app). On a thin line on the Mi TV, early stalls dropped from 2 of 3 plays to 1 of 3, for about one more second before the picture starts.
- Encoder starts over the test cells: 64 → 51. Details: docs/qa/streaming-efficiency/REPORT.md ("Built").

## 1.15.46 — 2026-11-28

- **Admin → Server → Network for streaming.** Shows how the server sends video and how much data gets lost on the way. "Turn on BBR" switches the server to the way of sending that kept films playing on lossy long connections in the streaming research (one connection at 1 % loss: 2.9 → 18.8 Mbit/s of a 20 Mbit/s line), and Undo puts it back. "Use HTTP/2 for video" makes Caddy stop offering HTTP/3 (which BBR does not steer); the new Caddyfile is checked before Caddy reloads, and "Back to HTTP/3" undoes it. A one-time setup line (shown there, with Copy) installs the small root helper that does this; after it, no password is needed. Details: docs/network-for-streaming.md.

## 1.15.45 — 2026-11-26

- **Subtitle files saved as UTF-16 now read right** (Notepad's "Unicode", some rippers' default). They were read as Windows-1251 and showed as "яю1" with no lines, on the website, the TV and in Clipwave — found on Troy's English subtitles while testing Clipwave on the real library.

## 1.15.44 — 2026-11-26

- **Clipwave can read the library.** A new read-only API at `/clipwave/v1` (the Clipwave Media Server API v1): search, browse, a show's episodes, a film's or episode's full facts, subtitles as SRT, the original file with Range requests, posters, and two cuts made by the server — a clip as MP4 (video copied, sound to AAC) and the whole sound track as small Opus audio. Every request needs an access key; nothing else opens it, and a key opens nothing else. Details: docs/clipwave-api.md.
- **Admin → Server → Clipwave access:** create a key (shown once, with a Copy button), see when each was last used, remove one (it stops at once). The section also shows the address to paste into Clipwave.

## 1.15.43 — 2026-11-23

- **Pick together, polished after a full Mi TV walk.** A second round on the TV starts clean (no "No" left lit, no dimmed first card); the long seats line fits; a guest's waiting room no longer shows the word "false"; someone already in the room who reloads after Play sees the pick instead of "They have already picked"; the empty TV lobby shows one hint; the start line and the tutorial say the TV votes with its remote too.
- **Aurora TV 5.9.9** and **Aurora for Android phones 1.1.11** carry these.
- Tests: the skip-intro browser test watches the live button; a store test no longer trips over Linux's coarse file times.

## 1.15.42 — 2026-11-22

- **Pick together, fresh every night.** Every card ever dealt to a room is remembered for everyone in it, so a title is never dealt to them again (when nothing fresh fits, the room is told plainly). Decks lead with titles nobody in the room has probably seen (watched, started, rated, on My List, followed, or answered in Swipe your taste), mix in this year's new films and series from Browse and Trending, and are shuffled much more each time.
- **The TV votes.** A big "Vote here with the remote" key in the TV's lobby (right yes, left no, down maybe); a TV and a phone on the same profile are now two seats, "Elia (TV)" and "Elia (phone)". After "No match", anyone can deal more cards, not only the host.
- **Aurora TV 5.9.8** and **Aurora for Android phones 1.1.10** carry the new Pick together.

## 1.15.41 — 2026-11-22

- **Get another version, fixed (Haven S3E7 reports).** A finished replacement waiting for someone to stop watching the old copy was swept away when the next episode landed in the same folder - and the swap then removed the old copy too. Now a waiting replacement keeps its file, and the old copy is never removed unless the new one is really there.
- **No foreign voice-overs as the pick.** A Russian channel's voice-over (a Cyrillic name, LostFilm, Sony Sci-Fi, MVO…) is no longer counted as English for "Wrong language", never gets the ★, and is labelled "Russian voice-over"; for any other reason it goes to the foot of the list. A finished copy like that with unlabelled sound is turned down for "Wrong language" and the next copy is tried.
- **AVI on the TV and phone app** goes through the server from the start instead of failing a direct play first (it took 33 s to a picture).
- **Admin:** a failed replacement's reason now shows in its problem report and its Copy for Claude.

## 1.15.40 — 2026-11-20

- **Full real glass, everywhere (website and Android phone app).** The calm version from 1.15.39 is gone: every glass pane now wears exactly the bars' glass - episode cards and their buttons, rows, Downloads, the search field and its suggestions, chips, Settings, menus, sheets, dialogs, messages, the Calendar (its list rows too), What's new, the Remote, and the phone's side menu. On a computer or tablet the search field bends what is behind it, like the top bar. Nothing moves, words read as clearly as before, and scrolling is as smooth as before.
- **Aurora for Android phones 1.1.9** — the same full glass on every pane: rows, cards, chips, fields, sheets, the profile menu, the Calendar and the Remote.

## 1.15.39 — 2026-11-20

- **Real glass, everywhere (website).** Every glass pane now wears the same glass as the bars: episode cards and their side buttons, the search field and its suggestions, chips and filters, Settings, the Calendar (its days, the day's pane and Next up), menus, sheets, dialogs and messages. No line along the top, a soft violet glow at the foot and a faint violet and mint edge, kept calm so long lists stay easy to read. Nothing moves, words read as clearly as before, and scrolling is as smooth as before. The phone's side menu keeps its look.

## 1.15.38 — 2026-11-20

- **Pull from GitHub no longer stops on package-lock.json (admin page).** A server's own `npm install` rewrites that one file, and then every pull refused with "your local changes would be overwritten". Pull, Update and restart, and Install dependencies now put package-lock.json back to the committed version (only that file; any other file changed by hand still stops the pull).

## 1.15.37 — 2026-11-20

- **Real glass (website and Android phone app).** The bars and glass buttons that float over pictures now look like thick glass. On the website the top bar, the phone's bottom bar, the hero's glass button and a paused film's controls bend what is behind them, and its edges split into red and blue, like a lens (Chrome, Edge and Android browsers; Safari and Firefox get the rest of the look). Every glass button has a rim that catches the light at its sides and foot in Aurora's violet and mint, a darker top, a soft violet glow below, and no line along the top. Words read as clearly as before, scrolling and playback are as smooth as before, and the TV keeps its look.
- **Aurora for Android phones 1.1.8** — the new glass rim on the bars and round buttons.

## 1.15.36 — 2026-11-19

- **Continue Watching made reliable (website, TV, phone app and the TV launcher).** Each series has one card everywhere: back from the player the row shows the next episode instead of keeping the old one beside it. The row is read after the player's last save, and again when the app or the tab comes back, so it follows every device. The TV keeps its focus on the row when a finished title leaves it. Cards show and resume from the newest spot, whichever device saved it; opening and leaving a title no longer moves the resume point back. Up next survives finished episodes leaving the disk and never offers another copy of the episode just finished. A stream titled with its year joins its library show. Minutes watched offline and sent later keep their real time (even when the phone's clock is off) instead of jumping the row back. Undo after ✕ puts the card back in its place, and stays done after a restart. The TV launcher's rows follow a ✕ and leaving with the Home button.
- TV 5.9.7 and Android phone 1.1.7 — Continue Watching.

## 1.15.35 — 2026-11-12

- **Saving to this device: no pieces left behind.** When a save ran out of room or was cancelled half-way, pieces that were still being written could stay on the device; Aurora now waits for them and clears up everything (website).
- **"Saved on this device" is always said**, also for an episode that finished saving in the first seconds after Aurora opened (website).

## 1.15.34 — 2026-11-12

- **Game night on the TV (TV 5.9.6).** Pick together turns the TV into the party: the code as a ticket, everyone takes a seat, a ribbon for each voter, and a reveal with a drumroll, a tie-break when it's close and one burst for tonight's pick; the TV can vote with the remote too (right yes, left no, down maybe). Pick for me draws its answer on a reel, Taste is a real deck with stamps and a star meter, and Your Aurora Wrapped tells your year as a story (Settings). Children mode gets kind words only.
- **The greeting on a phone's Home** fades away before it reaches the logo and the round buttons as you scroll, instead of sliding under them (website and Android app).
- **Recommend always names the title** on the Android app, also when the title was opened from a link (Android phone 1.1.6).
- **The words on a phone's bottom bar** read clearly over the brightest posters (website).
- **Report a problem on the TV:** its buttons sit at the bottom of the sheet, so the focus ring around Send is never cut.

## 1.15.33 — 2026-11-11

- **Children mode (website, TV and phone app).** One press cleans the feed for your child on every device signed in to your account. You pick who is watching each time you turn it on (All ages, 7+, 12+ or 16+); a younger age is one press, an older one or leaving asks for your passcode, which you choose the first time and Aurora remembers. Every screen of the account follows at once, and the server's age check filters everything, so nothing slips through. Forgot the passcode? Your account's password (or Google on the website) clears it, and so can the admin page.
- **Kids profiles are now Children mode.** Each kids profile becomes an account with Children mode on at its old age, and the household PIN is its passcode, so nothing opens up for a child. A backup is kept and the change can be undone.
- TV 5.9.5 and Android phone 1.1.5 — Children mode, and the KIDS badge in the same mint everywhere.

## 1.15.32 — 2026-11-11

- **My downloads: "Keep going" gives the Cancel button back.** If the page refreshed while you were being asked whether to cancel, the button stayed greyed out after you chose to keep the download.

## 1.15.31 — 2026-11-11

- **A clearer glass (website and Android phone app).** The bars and buttons that float over pictures (the top bar, the bar at the bottom of a phone, the round buttons, the buttons on a title's picture, the player's controls) are clearer: the picture's colour comes through, the tab you are on is violet, and there is no bright line along the top. Menus, sheets and the phone's side menu keep their look. On the Android app the bottom bar is a little darker, so rows scrolling under it don't show through.
- **"Save it to this device when it arrives" no longer misses an episode** that becomes ready while the device is already checking its list.
- **Aurora for Android phones 1.1.4** — the clearer glass.

## 1.15.30 — 2026-11-11

- **Film or series, at a glance in search (website too).** The website's results and suggestions now carry the same small sign as the TV and the phone app: a gold film strip for a film, a blue screen for a series.
- **Choose the episodes to save (website and phone app).** "Save the next 3" and "Save the season" make way for one button, Choose episodes: tick the ones you want (the next ones you haven't watched come ticked), Select all for a season, pick the size once, see the total and the room left, then Save. Episodes the server doesn't have yet save themselves when they arrive.
- **Aurora for Android phones 1.1.3.**
  - Offline watching like the website: "This device too" on anything on its way (a film, an episode, a season or a whole show) saves it to the phone by itself when it arrives; saves can be paused and pick up where they stopped, a dropped connection is waited out; choose the sound when you save and every subtitle is kept; "Keep the next episode ready" (off unless you turn it on); a calm "No connection" line, and a start with no connection opens on what is on the phone. Nothing leaves the phone unless you remove it, and every Remove can be undone.
  - The remote does everything the website's does: a touchpad (swipe to move, tap to select), a time bar you can drag, ±10 and ±30 seconds, subtitle timing, Continue Watching to start something on the TV, volume with its level, rename a TV, and it works sideways.
  - Wrapped is a story of eleven chapters with your viewer type and a picture to share; Pick for me lands its pick on a reel; Taste is a real deck; Pick together reveals the winner like a game show.
  - Home: the greeting sits on the picture with Aurora's line under it, new each visit (kids get friendly lines only).
  - Small things put right: a taller bar at the bottom clear of the gesture line, sheets that stay above the keyboard, a title page's buttons that show they scroll, the player's bottom row upright, the score beside the star after a display-size change.

## 1.15.29 — 2026-11-11

- **The player's menu reads over a bright picture again (website, on a computer).** Settings, subtitles and speed had turned see-through in 1.15.28, so over a light scene the words disappeared. The menu has its dark glass body back.
- **The Settings button's gear sits in the middle of its circle (website, on a phone).** Since the taller bar at the bottom it sat a little low.
- **Downloads stays beside Settings (website, on a computer).** The button no longer comes and goes: with nothing downloading it is a plain download button to My downloads; it shows the progress while something downloads and the count once things are ready, and it no longer fades out of sight after ten seconds.
- **Film or series, at a glance in search (TV and phone app).** A gold film strip for a film, a blue screen for a series, on every result and suggestion. The website follows once its look is chosen.
- **A show's page on the TV lists its genres**, as a film's page always did.
- **Continue Watching, tidied (website, TV, phone app).** One card per series (its newest episode, whether downloaded or streamed); finished films and episodes leave the row, and a stop in the end credits counts as finished; the up-next card skips episodes already watched; ✕ on an episode card takes the whole series off until you watch it again.
- **Start over stays a little longer** when you come back to something you were watching: six seconds instead of four (website, TV, phone app).
- **Kids profiles see only kind words on Home** from the first moment: the page no longer shows a teasing line of its own before the server's friendly one arrives.
- TV 5.9.4.

## 1.15.28 — 2026-11-11

- **Wrapped, Pick for me, Taste and Pick together play like games (website).** Wrapped is a story you tap through, with numbers that count up and a card to share at the end. Pick for me draws your film like a reel that slows and lands. Taste is a deck of cards you throw right or left. Pick together plays in turns, with a tally and a reveal. What they do is the same; the TV and the phone app get the same look in their next update.
- **Watching with no connection, made simple (website).** One name and one sign everywhere: Save to this device. A ring on the poster fills as it saves. You can ask for a film, an episode or a whole show before the server has it, and it saves itself when the server's copy is ready. Pack for a trip saves what you are in the middle of in one go. A save can be paused and picked up again, takes every subtitle and the sound you chose, and is quicker in Chrome. With no connection, Aurora shows what is on this device instead of an empty page. Nothing is ever removed from your device by itself.
- **Report a problem tells us what happened** (website, TV, phone app, and the admin page that reads it). A report now carries the last things you did, your device and what the player was doing. Nothing you type is recorded (no passwords, names or messages; the words of a search are the one exception). "See what will be sent" shows you exactly what goes.
- **Home on a phone sits right (website).** On an iPhone the big picture starts below the settings and profile buttons and the greeting sits on it, top left, with a soft shade from the top so it reads over any picture. The Aurora mark's box fits the mark, the bar at the bottom is a little taller, and the row of buttons on a title's page shows that it scrolls sideways.
- **Aurora has a lot more to say.** The line under the greeting has 891 lines for 73 situations: the hour, the day, a show you left, a long night, a week away. It teases habits and taste, never the person. Kids get friendly lines only.
- **Smoother to look at.** The sky keeps moving while you scroll on a computer. A picture that arrives sharper fades in softly. Pages and the server do less work for the same result, and nothing looks different for it.
- **Small things put right** on the website, the admin page and the TV (Aurora TV 5.9.3): words that were cut, rows too close to the edge, a clock that was hard to read, Back that went to the wrong place.
- The phone app's update (1.1.3) follows separately.

## 1.15.27 — 2026-11-10

- **The Calendar is a real month** on the website, the TV and the phone app (Aurora TV 5.9.2, Aurora for Android phones 1.1.2). Each day shows its releases as posters (fanned on wide screens, one poster filling the day on phones and the TV), with the kind on a coloured edge and a tick for what's already on the server. The picked day's releases sit beside or under the month with Play and Save & watch. There is a Next up line, a Month / List switch remembered per device, the keyboard, D-pad and swipe to move between days and months, and reduced motion is honoured. Days and "today" follow the device's own time zone and week start. Older apps keep their unchanged lists.
- **Posters ready as you scroll (computers).** Scrolling Home with a mouse met empty tiles and a screenful of posters sharpening at once. Now the posters further down are fetched, a few at a time, once the top of the page is in; a poster that arrives out of sight is simply there when you reach it; and a shelf the mouse rests on gets the rest of its row ready, so its arrow pages onto pictures. Measured 70 ms from the server at a brisk scroll: posters in place on arrival 66 % → 100 %. Not on slow lines, under Data saver, or on phones (which already load two screens ahead). Nothing looks different once a picture is in.
- **Icons in the phone menu.** On the website on phones, every line in More now leads with an icon, the Android app's own glyph for that place, lined up in one column. Words, order and tap targets are unchanged, and the icons are skipped by screen readers.

## 1.15.26 — 2026-11-09

**Aurora TV 5.9.1 and Aurora for Android phones 1.1.1** (checked on the Mi TV and the phone) — the apps catch up with the website:
- **Watch franchises in order:** the line on a film's page, the franchise page with release or story order, the next film at the end, and Continue the franchise on Home.
- **Calendar** in the TV's menu and in More on the phone.
- **Pictures on the timeline:** on the TV, a tap steps 10 seconds, holding glides and speeds up, letting go stops at once, OK jumps there and Back cancels; the picture follows you.
- **The Next episode countdown** at the credits, with Watch credits.
- **The same download words as the website** ("Downloading · 42%", "Almost there…"). On the phone, Pick together shows its QR code and is on the AI page, long TV names show in full, small screens no longer cut settings notes, and a title opened from a link turns to Play as soon as it lands.

## 1.15.25 — 2026-11-09

- **Pictures on the timeline.** Drag the bar, hover it or skip with the arrow keys and you see the moment you'll land on. Aurora makes small preview pictures for every title in the background (about 1.4 MB a title, when it lands and at night).
- **The Next episode countdown is back** at the credits: the next episode's picture, "Starts in 15" with a filling bar, Play now and Watch credits. It had been switched off whenever Aurora guessed a scene followed the credits — now it counts down and says so.
- On the TV and phone apps (with their next update): the same pictures, and on the TV holding left or right glides smoothly and speeds up, a tap steps 10 seconds, and letting go stops at once.

## 1.15.24 — 2026-11-09

- **Calendar.** New episodes, season premieres and film release dates (cinema, and out to stream or buy) for everything in your My List, the shows you follow and the shows you've been watching — by day, in Coming up (next 60 days) and Recently out (last 14). It shows what's already on the server, with Play, and Save & watch for what isn't (only when you press it). In the menu on the computer, in More on phones, and on the TV with its next update. Kids see only what they're allowed.

## 1.15.23 — 2026-11-09

- Admin → On disk: a film that just landed on a drive is counted as Aurora's within about half a minute (it showed as "Other" until the six-hourly count). The same after a title is moved between drives or deleted.

## 1.15.22 — 2026-11-09

**Aurora TV 5.9.0** (checked on the Mi TV) — everything the TV had been waiting for since 5.8.4:
- **Play on TV:** a title sent from a phone or computer starts on the TV at the same second; a TV on "Who's watching?" asks for the profile's password or PIN first and never skips a lock. If another app is in front, the sender is told to open Aurora on the TV.
- **Pick together** on the big screen, **Hebrew subtitles (עברית AI) and Fix timing**, **Save & watch** instead of streaming straight from a torrent, "Other" asks what's wrong first, **tell me when it's ready**, plays the **overnight-prepared** copies, and the new download and drive messages.
- Franchise order and the newest pieces come in the next TV update.

## 1.15.21 — 2026-11-09

- **Watch franchises in order.** 165 franchises, each film checked: the Marvel Cinematic Universe, DC, Star Wars with its series, the Wizarding World, Middle-earth, Bond, Fast & Furious, Alien and Predator, the Conjuring universe, MonsterVerse and many more, plus TMDB collections where the server has a TMDB key. A film's page says where it sits ("Part of the Marvel Cinematic Universe · 12 of 34"); Watch in order lists every entry with what's on the server and what you've seen, in release or story order (your choice follows you to every device). Missing films are saved from their own page — nothing downloads by itself. At the end of a film the next one is offered (a countdown only when it's on the server), and Home has Continue the franchise. On the website now; on the TV and phone apps with their next update.

## 1.15.20 — 2026-11-09

**Aurora for Android phones 1.1.0** (phones offer the update by themselves) — and Play on TV on the website.
- **Play on TV / Continue on this phone.** Press Play on TV on a title, an episode or in the player (website or phone app): your TV wakes and plays it from the same second, and your phone or computer becomes its remote. "Continue on this phone" brings it back. A TV on "Who's watching?" asks for the profile's PIN or password and never skips a lock; only the household can send to a TV, kids profiles never.
- **The phone app catches up with the website:** a More menu with every screen (the same list and words as the website's), a TV button at the top while one of your TVs is on, Pick together, Hebrew subtitles and Fix timing, Save & watch (no streaming straight from a torrent), "Other" asks what's wrong first, tell me when it's ready, the overnight-prepared copies, and the night sky on sign-in.
- **Storage on the phone** (Settings → Saved on this phone): save to the SD card, a space limit, tidy up an episode a day after you finish it (off by default), keep the next 2 episodes ready on Wi-Fi (off by default), and save a whole season in one go.
- Aurora TV 5.9.0 with all of this follows after its check on the TV.

## 1.15.19 — 2026-11-09

- **Behind the scenes: a small database for the records that grow.** Viewing sessions, watch history, statistics, downloads, uploads, requests, reports and a few more now live in `data/aurora.db` (SQLite), writing only what changed instead of rewriting whole files. On the first start each one moves over inside a checked step (counts and contents compared both ways) and its old file is kept as `.migrated-<date>`; if anything goes wrong that record simply stays a file. Profiles, sign-ins and settings stay as files. Backups keep holding every record. Going back: `node scripts/sqlite-export.js`, or `"sqlite": false` in config.json.

## 1.15.18 — 2026-11-09

- **Pick together — what do we watch tonight?** Start it on the TV (or the website or phone), everyone in the room joins with the code or QR on their phone and swipes yes, maybe or no at the same time. The deck is built from everyone's tastes, puts what's on the server first and skips what everyone has seen; anyone can add titles by search. The pick shows on the TV with a short why ("3 of 3 said yes"), and one press plays it; "Something else" shows the next. Household only, codes expire, a short tutorial the first time, and kids' age limits apply when a kids profile joins. On the website now; on the TV and phone apps with their next update.

## 1.15.17 — 2026-11-09

- **Hebrew subtitles for everything.** A film or episode with no Hebrew subtitles gets one translated with AI for people whose subtitles are Hebrew, listed as "עברית (AI)": every line keeps its timing, reads right to left and stays short. It needs the server's AI key and keeps to a daily budget. "Resync subtitles" is now **Fix timing**, and "Use the file's own timing" puts a track back, on the website, TV and phone.
- **Search in Hebrew.** Type a title the way you say it (פרנדס, ספיידרמן) or its Hebrew name (שובר שורות) and it's found; the wrong keyboard language is worked out too. Hebrew searches are also faster.
- **Tonight's episodes, ready tomorrow.** The next episode of every show someone is watching downloads ahead, and at night, while nobody watches, Aurora prepares what your devices can't play as it is, so it starts faster with no live conversion. It pauses the moment someone starts watching. Admin → Downloads → Overnight.
- **Every screen on small phones.** On the phone website, More opens a menu like the TV's, with every screen in it; tab names never get cut. The pictures you can see now load first (the hero on a slow line in about half the time).
- **Copies of the household's data on every drive** (Admin → Backups, off until you switch it on): checked daily copies, 7 daily and 4 weekly per drive, and a restore that puts the current data aside first.
- The website's posters and backdrops come as AVIF where the browser supports it: about a sixth fewer bytes, the same picture. The TV and phone apps get their usual format.
- On the TV and phone apps, the subtitle menu, prepared copies and the rest arrive with their next update.

## 1.15.16 — 2026-11-09

- **Admin: what to delete, suggested clearly.** Admin → Downloads → Free up space now suggests every film and episode nobody has touched for 45 days ("Nobody watched for 52 days · last played by Niso on Sep 18", "Never played · arrived Sep 10"), beside the titles everyone has finished and the extra copies. Each row shows its size, drive and who asked for it; select a group, see the total, confirm once. Nothing is ever removed unless you choose it.
- **Kept for people who are away:** someone who hasn't connected since they last watched keeps that title (and for a show the next episode), so it's there when they come back; admin lists these with "away since…". Titles you pin with Keep, and films you uploaded yourself, are never suggested. "Removed recently" lists what was removed, when and why.
- Titles being moved between drives are never offered for deletion.

## 1.15.15 — 2026-11-09

**Storage drives, better.**
- The speed check fits its time on slow network drives, says what it measured even when cut short, cleans up its test file and never marks a slow drive "Not answering". Network drives are scored by what they can serve at once ("about N 1080p and M 4K streams"): Fast, Good, Fine for 1080p or Too slow.
- Aurora's share of a drive is counted properly (each file once, by the space it really takes), and says so when it can't be exact.
- **Keep the fast drive for new and 4K titles** (on by default): new 4K, what someone is about to watch and personal requests go to the fastest drive; when it runs low, titles nobody has played for 60 days move to a roomier drive, safely and one at a time, never while being watched, and keep their place in everyone's history and lists.
- **Stop using this drive:** moves its titles to the other drives first, or takes an empty or gone drive out of use — no alerts afterwards.
- **Tune this network drive:** after a one-time helper setup on the server, admin can switch a network share to faster settings and shows the speed before and after, with Put it back.

## 1.15.14 — 2026-11-09

- **"Problem with this copy → Other" asks what's wrong first.** A box to say it in your own words, then a plain question: get another version, or just send the report. Nothing downloads until you pick a version, and both steps say so. Your words reach the admin with the report.
- On the TV and phone apps, the same steps arrive with their next update — together with Play on a title not on the server, which will save it and play it once it's in instead of streaming it straight away.

## 1.15.13 — 2026-11-08

- **More storage drives.** Admin → Downloads → On disk shows every drive the server has, network drives too: how much is used in total and by Aurora (GB and %), what's free, and a speed score from a short test. Press **Use this drive too** and Aurora checks it can write there, makes its Movies and Shows folders and starts using it — nothing already on it is moved or deleted. New downloads go to the drive with the most room (a show's new episodes stay where the show is), and each drive can be stopped for new downloads.
- **A storage drive that stops answering** never freezes Aurora. Titles on it say plainly that the drive isn't answering and the admin has been told; everything else keeps playing. The admin page shows "Needs you", one alert goes to the admin's phone (and one when it's back), and everything resumes by itself.
- **Who downloaded what, and when:** every download in admin shows who asked for it and when it was asked for or landed, with a filter by person and a line per person ("Niso — 14 downloads · 182 GB · last Nov 6").
- **Admin scrolls again on a computer:** the mouse wheel didn't move the admin page, and the title row didn't stay on top.

## 1.15.12 — 2026-11-06

- **The right language, checked.** Before a replacement copy goes in, Aurora reads its audio tracks. A copy clearly in another language is set aside and the next one is tried ("That copy was in English, not Hebrew — now trying another"); a copy that doesn't say its language goes in with a short note to report it again if it's wrong. Other finished downloads get the same check when your audio language is set and the file says its language.
- **Tell me when it's ready.** When something you asked for has downloaded, Aurora says so on every device you use (and by push, where you turned push on). It's on for everyone; turn it off in Settings → Notifications. Automatic downloads nobody asked for stay quiet.
- **Admin:** a disk forecast ("about 47 days until full at this week's pace") on Downloads and in the Disk line, and Free up space: titles everyone who started has finished, on nobody's My List and older than 60 days, plus extra copies of the same title. Nothing is removed without your OK, and nothing being played.
- On the TV and phone apps, the notices use the same words with their next update.

## 1.15.11 — 2026-11-04

**Real watch time** — on the website, Aurora TV 5.8.4 and Aurora for Android phones 1.0.4.
- **Only what really plays counts.** Watch time used to run from a session's first report to its last, paused or not, so a TV left paused for three days showed 71 hours for one 40-minute episode. Now only time a film or episode is actually playing counts: never paused, buffering, seeking, the end screen, a sleeping laptop, a switched-off TV or a lost connection. 10 minutes at 2× counts as 10 minutes, and two screens of one person on the same title count once.
- **Older apps can't over-count either:** the server judges them by how far the film really moved.
- **The numbers already saved are corrected** once, after a backup: impossible totals are brought back to what could really have been watched.
- **Films watched offline on the phone count too**, and arrive once when the phone is back online.
- **Who's connected is really connected.** Every screen answers a small check about once a minute; one that stops answering (turned off, lid closed, Wi-Fi gone, app killed) is shown as gone within about 2½ minutes. A screen on the profile wall no longer counts as connected.
- **Admin Activity, redesigned and live:** who is watching now (what, where in it, on which screen, playing or paused), every screen, watch time today and over 7 days per person and per title, and recent plays. It updates by itself without reloading or jumping.

## 1.15.10 — 2026-11-03

- **iPhone, opened from the Home Screen:** the search box, page headings and the profile menu no longer run under the buttons at the top. Search, Movies, Shows, My List, Settings, What's new, My downloads, Wrapped, Swipe your taste, the recommendation lists and the rest now sit the same distance below the buttons as they do in Safari.
- **Readable over bright posters:** the small messages at the bottom and the phone's tab bar have a darker glass under them, so their words stay clear over any picture instead of smearing into colour. Messages wrap onto a second line when they need to.

## 1.15.9 — 2026-11-03

**Downloads, rebuilt where it mattered.**
- **No more stuck at 0 B/s holding up the queue.** A download that finished between two checks used to look like 0 % for good and was restarted again and again; fixed. A copy nobody is sharing stops taking a place in the queue after 3–4 minutes, so the others start, and it keeps looking for people to share it in the background.
- **A copy that won't download is swapped by itself.** After 8–12 minutes with nothing arriving (or at once for a fake or broken file), Aurora tries the next-best copy: same quality first, then one step down, best shared first, and never a cinema copy or a dub. The bad copy is set aside, the download keeps its place, and you're told in plain words, like "No one was sharing that copy — now trying another (1080p · 1.4 GB)". After 4 copies it waits and tries again later, then says so plainly instead of looping.
- **The next episode first.** What someone is watching right now, and its next episode, goes ahead of everything else. When it's quick (1.5 GB or less, well shared, a few minutes), other downloads slow down for a moment and pick up again by themselves once it lands. A person's own download is never held back for long.
- **Fairer and steadier.** Oldest request first; a season pack takes one place, not one per episode; a full disk waits instead of failing; two episodes of the same pack no longer undo each other; fakes, samples and wrong files never reach the library; downloads survive a restart from where they were; each episode of a pack shows its own speed and time left; the same title from the same episode asked twice downloads once; finished files are linked into the library instead of copied.
- The download engine is tuned for a fast line and disk, and the server log no longer fills with progress lines. Admin shows each download's state, priority and which copy it is on.

## 1.15.8 — 2026-11-03

- **A simpler admin.** Every admin screen now opens with one answer: "Everything works", "Needs you" or "Down", with the reason and the fix, and five short lines (site, playback, streaming, disk, downloads). Minor warnings never turn it red; they wait behind "minor notes". Restart is at the top of every screen and asks first. People, password resets and held downloads waiting for you sit right under it. Everything else (stats, tables, logs, timings) is behind a closed Details, each with Copy for Claude, plus one Copy everything for Claude. The server page on a phone went from about 9,800 px tall to 1,100.
- The downloads in flight no longer make the page jump: rows update in place.

## 1.15.7 — 2026-11-02

From the household's reports — on the website, Aurora TV 5.8.3 and Aurora for Android phones 1.0.3.
- **Cancel a download, anywhere.** Cancel is now on title pages and on the versions list as well as My downloads, and on the TV and phone also when you hold an episode. It always asks first, so a stray press changes nothing. What's on its way now sits at the top of My downloads on the TV and phone.
- **How many downloads you have.** One line, like "3 downloading · 1 queued · 13 ready", in Settings and My downloads on the TV and phone, and in My downloads and the profile menu on the website. It only counts them; there is no limit.
- **Wrong language.** Reporting a copy as Wrong language now leaves out copies that name that language and puts the one you want first. If a try is cancelled or fails, Aurora says who or why, and Pick another version lists the next ones. Copies that don't name a language in their title can still turn out wrong.
- The admin panel and My downloads now say who cancelled a replacement, and reports from the player carry the app's version.
- On the website's My downloads, opened directly on an open server, every job showed as someone else's. Fixed.

## 1.15.6 — 2026-10-31

**Sign-in, sign-up and passwords** — on the website, Aurora TV 5.8.2 and Aurora for Android phones 1.0.2.
- **New sign-in screens.** Calmer and clearer in Aurora's own look, on every screen size: visible labels, Show/Hide password, a Caps Lock warning, the password rules and a strength hint up front, errors next to the field without wiping what you typed, and password managers fill everything in correctly. On the TV the same look at 10 feet, easy with the remote.
- **Continue with Google on the phone app.** It opens Google's own sign-in and comes straight back into the app, signed in.
- **Google sign-up asks for a password.** A new account always gets its own password, on every app. Profiles made with Google before are asked to set one at their next Google sign-in.
- **Forgot password? Reset it yourself.** On every sign-in screen: confirm with Google if your profile uses it, change it from a phone or browser you're still signed in on, or ask the household admin (they approve it in People, or read you a one-time code). Other devices are signed out after a reset unless you keep them.
- For the admin: People shows password-reset requests (Approve / Decline), a Reset code button and each person's password events.
- Older apps that can't ask for a password are told to update.

## 1.15.5 — 2026-10-29

**Aurora for Android phones 1.0.1** — phones with 1.0.0 offer the update by themselves.
- **The website's look, sizes and all.** The app now has the website's night sky, its frosted top bar and tabs, and the same sizes for the hero, rows, posters, Continue Watching, title pages (episodes are cards that scroll sideways), Search, Settings, the profile menu, the profile wall and sign-in. It was checked on small, mid-size, large and foldable phones, with the largest text, sideways and with the 3-button navigation bar. Still smooth on weak phones.
- **Sign in a TV.** Scanning the TV's QR code with the phone opens the app on "Sign this TV in?"; you can also type the TV's code under Settings → Sign in a TV or Your TVs.
- **New in the app:** Get another version (player, films, episodes), your star rating, the "On this server" lines, What's new, Get the apps, add a profile or request access, edit your profile and password, a profile photo, Wrapped and Swipe your taste.
- **Fixed:** the player's menus (subtitles, audio, speed, Watch together) ignored taps after the first launch; picture in picture for films saved on the phone; links that arrived on the profile wall, or after the app was closed with Back, were lost; more of the website's links open the right screen.
- **Safer updates.** An update is checked before it installs (its checksum, size, build and signature), resumes after a dropped connection, says plainly when the server can't be reached, never offers an older version and checks for room first. "Check for updates" is in Settings.
- Server: /phone-version.json carries the app's checksum, and the /install page shows a new app file at once.

## 1.15.4 — 2026-10-29

- **iPhone top bar.** On iPhones with the Dynamic Island (14 Pro and newer, 15, 16, 17) the logo and the buttons at the top sit a little lower, clear of the island, in Safari and from the Home Screen. Pages below them move down with them. The bar should also look sharper: the dark box behind the right-hand buttons is gone and the logo's glow no longer blurs it. In the classic look, the top bar no longer sits under the clock when Aurora is opened from the Home Screen. Notch iPhones, Android and landscape are unchanged.

## 1.15.3 — 2026-10-29

- **One-click downloads on /install.** A Download section near the top: a tile for each app — Android TV, Android phone, iPhone & iPad, Web — with its icon, version and size; one tap downloads the file (named like Aurora-TV-5.8.1.apk) or opens the right steps. Your own device's tile comes first. Each download has a Verify panel with its SHA-256. Platforms still to come (Windows, macOS, Linux, Fire TV, Samsung, LG, Apple TV) sit on one quiet "Coming later" line. New addresses /download/tv/latest and /download/phone/latest; /download and /download/phone work as before.
- The page's other headings are plainer too.

## 1.15.2 — 2026-10-29

- The /install page's opening is quieter: a plain "Aurora for your TV, phone and computer" and one short line, in a smaller heading.

## 1.15.1 — 2026-10-29

- **Aurora TV 5.8.1** (checked on the Mi TV, also with sign-in required): when the TV starts before its network is ready, it now keeps trying for up to 15 seconds and says "Still connecting…" instead of showing "Can't reach Aurora" after a moment — it opens Home by itself as soon as the server answers. Under the hood the TV app now shares its start-up, profile wall and player code with the new phone app; everything was re-checked on the Mi TV (start, profiles, Home, title pages, every way of playing, recovery, subtitles, audio tracks, skip intro, watch party, the phone remote, sign-in mode), with scrolling as smooth as 5.8.0.

## 1.15.0 — 2026-10-29

**Aurora for Android phones 1.0.0** — the first phone app, from the same code as the TV app (it installs beside the TV app and never replaces it). Get it at /install or /download/phone.
- Your whole Aurora on the phone in the glass look: Home with every row (household recommendations too), Movies, Shows, My List, Search with voice, title pages, Settings, portrait and landscape, Hebrew phones laid out right to left.
- A player made for touch: tap, double-tap to skip 10 s, drag to scrub, swipe for brightness and volume, pinch to fill the screen, lock; subtitles with your style, audio tracks, X-Ray, Skip intro / recap and Up next, and the same recovery as the website and the TV.
- Save films and episodes to the phone and watch them with no connection; picture in picture; controls on the lock screen and in the notification; watch parties; the phone as a remote for your TVs; recommend to your household.
- Made for older, weaker phones too: on a slow 2-core test phone Home opens in about a second and scrolls smoothly (under 4 % of frames late).
- It updates itself: the app offers a new version when this server has one (Android asks you to confirm the install).
- Server: the phone app has its own download (/download/phone), version check, usage and People-tab label, and Aurora serves the file that lets nufurora.com links open in the app.

## 1.14.7 — 2026-10-29

- **"Get the apps" is easy to find:** a quiet link at the bottom of the sign-in and request-access cards (also when adding a profile), and a row in the profile menu that opens from your picture at the top right, right after What's new. It opens the /install page. Rows in that menu are a little taller on touch screens so they're easier to hit.

## 1.14.6 — 2026-10-29

- **"Recommended by your household" looks the part on the website.** The add-to-My-List button sits neatly in the card's corner (a proper finger-sized target on phones, a green tick once added); "From Dana / and 10 others" is on two lines so the count is never cut off; "Show all recommended" sits by the row's title on wide screens. The Recommend picker keeps its title and Send in view with many people, explains greyed people in readable words, and lets the note grow as you type. The Show all page has a clear For you / You sent switch, a swipeable line of people on phones, and titles under the posters you sent. Hebrew names, titles and notes read the right way round. A title you marked "Not for me" no longer comes back when Home refreshes at the same moment.

## 1.14.5 — 2026-10-29

- **Skip intro gives the same, right answer every time.** A show's remembered intro kept a few seconds of the episode around it, and a second copy of an episode (a replaced version, or the same file under another name) matched those seconds too, so its intro end crept 5–10 s into the next scene — and the remembered intro grew with it. Now a remembered intro knows exactly where it starts and ends, and a copy of an episode is never used to judge another copy. The library is re-read once in the background after this update so intros that had grown are put right.

## 1.14.4 — 2026-10-29

- **A product page at /install** with every Aurora app in one place: the Android TV app (download, the Downloader address with a copy button, how to allow the install, and a QR code), iPhone and iPad (Add to Home Screen, in pictures), computers (install as an app, or just use the browser), and the Android phone app as soon as it exists. It shows each app's version, what's new in the latest releases, and a tour of the features with screenshots. It opens without signing in and shows nothing about your household or library. /download still hands a TV the app directly, as before.
- Settings → What's new links to "Get the apps", and the TV-code screen links to the TV app for a TV that doesn't have Aurora yet.

## 1.14.3 — 2026-10-29

- **The season list no longer flashes while an episode downloads.** Looking at another season during a download rebuilt every card and picture on every percent (and snapped the phone's episode rail back to the start); now only the downloading episode's bar and percentage move, in place. A download started on another device shows its progress on the card too, and when the episode lands its card turns into Play right away (it could stay a download card for up to a minute).

## 1.14.2 — 2026-10-28

- **"Recommended by your household" sits right under "Recommended for You" for everyone** — also for people who had moved or hidden a Home row before it existed (it used to land at the bottom of their Home). If you placed it yourself, it stays where you put it.
- **Aurora TV 5.8.0** (checked on the Mi TV, also with sign-in required):
  - **Household recommendations, redesigned for the TV:** the "From Dana / and 10 others" lines on two even lines that read on bright posters too, a proper "Show all" tile, a one-line person filter on the Show all page, compact "You sent" rows with a coloured status, a Recommend sheet whose note and Send always stay in view, Hebrew names and notes the right way round, and smoother scrolling along the row than before.
  - **Skip intro, Skip recap and Up next from 1.14.0 on the TV:** the button on the intro's very first frame, still there on an episode that just landed while it's being analysed, no false Skip recap, Up next on the credits card, and no countdown after a scene that follows the credits.

## 1.14.1 — 2026-10-28

- **A memory leak in the website player is fixed.** When the line or the server was slow, a subtitle that waited for the picture was mistaken for a failed one and reloaded, and the old subtitle track kept the whole player in memory after you left it. Old players are now freed every time (checked 18 times in a row, also on a deliberately slow line).
- **Saving offline on a phone can't stall any more.** Your own "Original" save ran at the very lowest priority, so on a busy server it could sit at "Preparing" for good; it now runs at the same priority as watching (copies made ahead of time stay at the lowest).
- **Classic look: notices in the player no longer cover the buttons.** A message like "Undo" sat over the dock for a few seconds and caught taps on Next episode, Subtitles and Settings; it now sits just above the dock. The glass look is unchanged.

## 1.14.0 — 2026-10-28

**Skip intro, Skip recap and Up next, rebuilt** (checked against the real intros, recaps and credits of 46 episodes, frame by frame):
- **Intros are found by their shared sound at any point in an episode** — music or a narrator, after a cold open of any length, short and long versions, a new theme in a new season — and the button appears on the intro's first moment and skips to its last. A show remembers its intros, so a single new episode is matched on its own; an episode without an intro gets no button. On Avatar: Seven Havens and The Last Airbender every intro is now found and placed within a fraction of a second (before: about two thirds, some 6–12 s off, E9 had none). On Silo, Ted, Reacher and The Magicians: found 10 % → 90 %.
- **Skip recap only when there really is a recap** — heard as the previous episodes, or confirmed by two databases; never on a first episode. The Last Airbender's false "Skip recap" is gone.
- **Up next comes when the credits start,** not during the last scene: found from the shared end theme and the "Written by" card on any background, colourful or black (The Last Airbender: within 0.3 s on all six, was up to 20 s off). After a scene that follows the credits, Up next waits without a countdown and the next episode starts when the film ends.
- **Three intro databases, checked against the sound:** SkipDB, TheIntroDB and now IntroDB; each answer is moved onto your copy or dropped, and the server learns per show which one is right.
- **Ready in time:** an episode is analysed as soon as it lands (and at once if someone presses Play first), in the background on the free cores and never while someone's film is being converted; the whole library is re-read once in the background after this update.
- The TV app's part (the button on the very first moment, the wait-for-analysis, Up next after a post-credits scene) comes with the next TV release.

## 1.13.11 — 2026-10-28

- **The website is lighter on weaker devices — looks and works exactly the same.** The glass sky no longer wakes on every frame just to wait; the Home greeting's shine rests while it is scrolled out of view (and picks up exactly where it would have been); a billboard change no longer decodes the whole picture for a brightness nobody used; Home reads the screen width once instead of once per shelf. Measured on a slowed phone and desktop (CPU ×4): scrolling Home 57.5 → 1 ms blocked, Back to Home painted 716 → 561 ms, opening a title 904 → 777 ms, the Movies grid 1743 → 1333 ms of work while scrolling, typing in search 84 → 72 ms per key. Before/after screenshots of every screen, both looks and five sizes, are identical.
- A measuring kit for the website ships in tools/webperf (with a baseline to compare against).

## 1.13.10 — 2026-10-28

- **Several people can start converted films at once without waiting on each other.** While someone is waiting for the first seconds of their film, conversions that are already well ahead of their own viewer (12 s or more) are held for a moment — paused on Linux, put on idle priority on Windows — and let go as soon as the waited-for piece is out, after 10 s at most, or the moment their own viewer comes close. Measured with real conversions on 8 cores: with 3 conversions running ahead, a newcomer's first piece came in 2.1 s instead of 8.3 s; nobody's film stopped mid-play in a 38-minute test with three converted streams and seeks.
- **A repackaged start (and a TV's seek) no longer fails with "Remux did not start in time" on a busy server:** its first piece is made at normal priority and it steps down only once it is playing.
- If the server is killed, its helper processes are always cleaned up, so nothing can stay paused.

## 1.13.9 — 2026-10-28

- **Resuming an episode on an iPhone starts much sooner.** The iPhone's own player always began at the very top of the film and only jumped to where you left off after loading the first pieces from the top — on the server that meant three start-ups instead of one. Now the film's address tells the iPhone where to start, and the server prepares exactly that spot first (measured on a copy of an iPhone's requests: 1.7 → 1.05 s, and 3.4–8.3 → 1.7–3.1 s for higher-quality episodes). If an iPhone ignores the hint, it simply works as before. AirPlay to an Apple TV is never moved by it.
- **Report a problem and admin's Slow starts now show the server's side of every start** (when the first piece was ready, and for mid-film waits the last pieces' times), so a slow report says whether the phone or the server was slow.
- Asking for an episode download with the word "series", "episode" or "tv" files it as an episode of the show (it was saved as a film); an unknown type is refused with a clear message.

## 1.13.8 — 2026-10-28

- **Aurora TV 5.7.1** (checked on the Mi TV, also with sign-in required): the TV player now recovers by itself like the website — after an error it reloads the same film at the same spot (twice, within a couple of seconds), a frozen picture is nudged and then reloaded, and only if that can't help a card says "The film stopped and didn't come back by itself" with Try again from the same spot (and a quiet retry every 30 s). It never restarts a film at 0:00 any more. Report a problem from the player puts you straight in its text box, and in Recommend the remote moves to and from the note reliably, also after typing.

## 1.13.7 — 2026-10-28

- **The picture never stands still for minutes any more.** When the browser's video pipeline breaks mid-film (a decoding error, or the browser refusing the video pieces), the website player now rebuilds the same stream at the same spot by itself — twice, within a couple of seconds — and only after a third failure in 3 minutes shows "The film stopped and didn't come back by itself" with Try again from the same spot (and quietly tries again every 30 s while it waits). A pause the browser makes by itself on an error is no longer mistaken for yours, and the freeze watcher now always ends a frozen picture with Try again instead of leaving it. Before, such a failure could switch to a full conversion and then leave a still picture with no message.

## 1.13.6 — 2026-10-28

- **A film playing straight from the file is no longer switched to a 480p conversion mid-film on a good line.** After a long while (or a seek) the browser keeps much of the film behind you and fetches just in time, only a few seconds ahead; the player took that for a slow line and dropped to a converted 480p copy — on older versions with a restart from 0:00. Now a short buffer only counts when this device's measured line really is too thin for the file; otherwise only real stalls decide. Measured over 2 hours of side-by-side playback: no step-down, no stalls, played to the end. The same long run found nothing that slowly gets worse (page memory, server memory, dropped frames all flat).

## 1.13.5 — 2026-10-28

- **No more hitch a few seconds after a seek on a converted film.** The quick first piece made right after a start, seek or resume used a simpler kind of H.264 than the rest of the film, and about 9 seconds later the player met the new kind mid-play and started its decoder over — a 120–140 ms jerk with dropped frames, felt by everyone in a watch party at every jump. The quick piece is now the same kind as the rest; seeks are just as fast, and the jerk is gone (0 dropped frames over 4 jumps in a 4-person party on 8 cores, from 4–12).

## 1.13.4 — 2026-10-28

- The saved library walk is written through a temporary file of its own per process and tidied up if the write fails, so two processes in one folder can never leave a broken file behind (the server would then read the folders again on start — safe, but slower). A test that shared the file with other tests now has its own.

## 1.13.3 — 2026-10-28

- **Aurora TV 5.7.0** (checked on the Mi TV, also with sign-in required): household recommendations on the TV — the "Recommended by your household" row on Home (with the people's names on each card, wrapping onto two lines), a "Show all recommended" tile when there are more than 15, Recommend from a title page or the hold-OK sheet with a face picker and a note, the hourly limit and the kids rules shown on the faces, "Not for me" with Undo, the arrival toast, and Settings → Recommendations. Also the start-up fixes of 1.13.1 on the TV (no 0:00 after a quality drop, the start-up steps in Report a problem), and focus rings at the edge of every sheet are no longer cut off.

## 1.13.2 — 2026-10-28

- **Seeking in a converted film no longer starts a second converter** next to the first one, and the player no longer gives up on a piece of video a fraction of a second after it starts arriving — which is what made a seek drop from 1080p to 480p.
- Small servers (2–4 cores) give a TV's converted copy every core; 8-core servers are unchanged. Two tests that assumed the old numbers, and one that needed ffprobe, now pass on Linux.

## 1.13.1 — 2026-10-28

**Faster starts and fewer stops** (most of the long waits after pressing Play were the subtitles, not the server or the line):
- **Subtitles no longer hold the picture.** A subtitle inside the video file is read out of the whole file on the server, and while the browser waited for it the picture froze right after its first frame — 15 to 29 seconds in tests, longer on a slower disk. The player now fetches subtitles itself in the background; the film plays at once and the subtitle appears when it's ready. All of a file's subtitles are read out in one quiet pass, and only the one you chose is fetched — after the first frame.
- **No more quality see-saw.** The player mistook the time the server spends converting for a slow internet line and kept dropping 1080p → 720p → 480p and back (11 converter restarts and a 12-second freeze in 25 minutes in a test; none now). After a drop in quality the film no longer sits at 0:00.
- **Conversions on a server without a graphics card:** the piece you're waiting for is made at the fastest setting, then quality catches up; on Linux they no longer run at low priority by mistake; a TV's converted copy isn't limited to one thread on small servers; pictures and thumbnails are made at low priority.
- A reverse proxy (nginx) can no longer hold back a film while it saves it to disk first; the start shows a spinner instead of a black page; a torrent with no peers moves to the next source after 25 s instead of 90.
- **Reports show where a start was slow:** Report a problem includes the start-up steps with their times, and admin → App health has "Slow starts" by step.

## 1.13.0 — 2026-10-28

- **Recommend to your household.** On a title page, the hold sheet or the end of a film, press Recommend, pick one or more people (with a short note if you like) and send. Kids only get what suits their age; someone who already watched it, turned recommendations off, or got four from you this hour is greyed with the reason ("More in 23 min").
- **"Recommended by your household"** on Home, right under Recommended for You: up to 15 titles, the ones more people recommended first, each saying who ("From Dana and 2 others"). Add it to My List with one tap on the card; "Not for me" hides it (the sender isn't told). "Show all recommended" opens a page with all of them when there are more than 15, filterable by person.
- **Settings → Recommendations:** turn them off, mute someone, and see what you sent (sent, seen, in their list, watching, watched).
- New ones arrive live: "Dana recommended Dune" with Show. Nothing is sent to anyone's phone.
- The TV app's side comes with the next TV release.

## 1.12.0 — 2026-10-28

- **Aurora TV 5.6.0** (checked on the Mi TV, also with sign-in required): the reworked watch party on the TV — host or join (from Home or by code), lands within a tenth of a second, follows every play, pause and jump, waits for a friend who stalls and starts together, rejoins by itself after a dropped connection, eight reactions, and "Leave — Dana hosts" to hand over. A TV joining a party now holds a frame just ahead and starts exactly when the party gets there (this TV's seeks take 0.4–1.5 s, so aiming a moving seek kept missing).
- **TV: no more 30-second freezes on a connection that dies silently** (Wi-Fi hand-over, a router dropping it): the player now gives up on a dead connection after 10–20 s and quietly reconnects, with the picture still playing from its buffer.
- Watch party host on the website only sends its position while its film is really playing (a host stuck at 0:00 after a quality change could pull guests back to 0:00).
- The New screen has "Watch together, calmly" and "Fewer freezes mid-film".

## 1.11.1 — 2026-10-27

**Five reasons a film got stuck mid-way, fixed** (found with long plays on every path; none was load or the viewer's internet):
- **iPhone after a server restart or a short network drop:** the player gave up after three quick tries and switched to a full re-encode from 0:00. It now keeps the last place the film was really moving, keeps trying for about a minute (1, 2, 4, 8, 15, 30 s), and then offers Try again — never a restart from the beginning.
- **A converted copy paused far ahead of its viewer still held an encoder,** so someone else got "busy" on every quality and sat at 0:00 (7 minutes in the test). A paused copy no longer counts.
- **On this kind of server (Windows), a copy lowered to idle priority was only raised when it made its next piece** — under load it never did, so pieces took 40–50 s. The viewer's next request now raises it.
- **Torrents played in one long stream** (a hidden tab, AirPlay, simple players) weren't counted as being watched, so at about 31 minutes the server let the torrent go and deleted what it had downloaded. An open stream now counts, and a player that is simply not reading isn't treated as a stalled swarm.
- The TV app's part of this (a connection that dies silently no longer freezes the picture for 30 s) comes with the next TV release.

## 1.11.0 — 2026-10-27

**Watch parties, reworked.**
- **Calm and together.** A guest lands where the party is when they join; after that nobody is moved while watching and the film's speed is never touched — one quiet check every 20 minutes, and only someone far off (10 s, 15 s on a converted stream) is moved at once. A pause puts everyone on the same frame; a jump lands everyone and then starts them together.
- **Waiting for a friend.** When someone's film stalls, the party waits ("Waiting for Dana…") and everyone starts again together; someone who drops out or takes longer than 20 s isn't waited for ("Going on without Dana").
- **Hosts can leave.** Leaving the player hands the party to the next person; the panel offers "Leave — Dana hosts" and "End for everyone".
- **Invite and react.** A big code with "Share the invite" (the share sheet on phones), who is here (host, you, anyone away), and eight reactions that float over everyone's picture with the sender's name.
- **iPhone:** if the browser won't start the film by itself, a big "Tap to join in" starts it right where the party is.
- Measured with three people (laptop, laptop, phone) over 3 minutes of watching: about 140 ms apart, no jumps, no speed changes; pause followed in 3–11 ms, a stall restarted everyone within 8 ms.
- Sign-in answers with a clear error instead of hanging when the server can't check a password (it hung when the computer ran out of memory).
- The TV app's side of this comes with the next TV release.

## 1.10.5 — 2026-10-27

- Add your own file (admin): Resume after a page reload says "Paused", refuses a different file and sends the rest from where the server stopped; a finished upload piece no longer stays in memory.

## 1.10.4 — 2026-10-27

- **Watch parties play calmly.** The picture no longer jumps every few seconds to chase a fraction of a second. Everyone is lined up once when they join; after that every play, pause and jump goes to everyone, a pause puts everyone on the same frame, and a quiet look every 20 minutes moves anyone more than a second off (3 s on a converted or torrent stream) back into step with one jump. Only someone left far behind (10 s, or 15 s converted) is moved at once. The film's speed is never changed any more, so the sound stays clean.

## 1.10.3 — 2026-10-27

- **Watch parties keep going.** A member is now a person on a device, not a connection: a reload, a phone lock, switching to the player or a short Wi-Fi drop no longer ends the party or drops a guest — the website rejoins by itself and lands where the party is. A host who stays away for 2 minutes hands the party to the next person instead of ending it. A press from someone who fell out is answered and they rejoin, or they're told the party ended.
- **Tighter sync.** Positions are worked out against the server's clock; every half second each guest checks its gap to the host and closes small gaps by playing 3–8 % faster or slower, bigger ones with a jump; a pause puts everyone on the same frame. Measured with three people (laptop, laptop, phone) on a server with sign-in: median 12 ms apart, worst 22 ms.

- **Add your own file (admin → Downloads).** Upload a video from this device — in pieces that resume after a dropped connection, with subtitles paired by name — or paste a Google Drive, Dropbox or direct link and the server downloads it (the Drive "virus scan" step handled; a file that isn't shared, or a web page instead of a video, is said plainly). Give the title and year (or show, season and episode) and it's filed as "Title (Year)", the library is rescanned and it's ready to play — or to watch together. Your own film isn't matched to a catalogue entry unless you ask; it gets a poster from one of its own frames.

## 1.10.2 — 2026-10-27

- **Torrent streams on a server that needs sign-in** (like nufurora.com) no longer fail until the download finishes: the server's own picture and sound readers now carry its internal pass, so a stream that has to be repackaged or converted starts as it should, with the full quality ladder.
- **More people can start a film at the same moment.** Measured on this PC with everyone pressing Play in the same 10 seconds: about 25 people watching at once before, about 35 now. A copy running far ahead of its viewer drops to the lowest priority (Windows), the torrent progress save no longer holds the server up on a busy disk, and the "disk nearly full" check reads a cached value instead of asking the disk on every request.
- The load-test harness that measures this ships in tools/loadtest (capacity.js); the full report is in docs/qa/capacity-2026-10/REPORT.md.

## 1.10.1 — 2026-10-26

- **Admin → Downloads → Suggest what to delete** now lists its suggestions with a tick box each (all ticked at first): poster, size and why it is suggested, episodes under their show with one box for the whole show, Select all / Select none, and a live "N items · X GB will be freed". Delete selected asks first and deletes only what is ticked; afterwards it says what was deleted and what was kept and why. A file someone is watching right now is shown greyed and can't be chosen. Works on a phone and with the keyboard.

## 1.10.0 — 2026-10-26

**The reports round: a bad copy can be swapped, cinema copies stay out, AirPlay on iPhone, search that doesn't give up.**

- **Get another version.** A copy in the library with burned-in subtitles, a bad picture, bad sound or the wrong language can be replaced by anyone grown-up, without the admin: Problem with this copy? on the title page (to the right of Versions on the TV), an episode's sources (hold it) or the player's menu. Say what is wrong, pick another version (★ BEST first, the copy you have left out) and it downloads like any of your downloads; the copy you have plays until the new one is in, then it takes its place under the same library entry, so your place, My List, ratings and links stay. If someone is watching the old copy, the swap waits until they stop. Cancel at any point, or a failed download, leaves everything as it was. Kids profiles don't see it. The release that was reported is remembered: nothing automatic picks it again and it is never ★ BEST. The admin sees every replacement in the Inbox (Replaced copies), in Problem reports with the reason, on the person's sheet and on the download row.
- **Cinema copies are never picked for you.** Aurora reads every release name for copies made before a film is out at home — CAM, TS / telesync, TC / telecine, screeners and early "HC" copies — and for subtitles burned into the picture. Those copies are listed last, marked (CAM, TS, BURNED-IN SUBS, with the reason in words), and asked about first ("This is not the real release — Download it anyway / Play it anyway"); burned-in copies come after every clean one. ★ BEST, Save & watch, the TV's one-press Play, episode downloads, smart downloads, follows and the second-source race never take a pre-release copy. A film that only has cinema copies says "Not out in good quality yet — only cinema recordings so far" (or "only early copies so far", or "Not out to watch at home yet") with its release dates, where Save & watch was; on the TV under the button, which then reads ≡ Sources. The same marks and question are in Get another version, and replacing a copy because of burned-in subtitles never stars another copy with burned-in subtitles.
- **My List only adds.** Adding a title to My List no longer starts a download (the toast just says "Added to My List"); My downloads and the TV lose the MY LIST / On hold rows and Start now. Copies My List already fetched keep their tidy-up (stale after 14 days, removed after 21, never one you downloaded by hand, watched or the admin kept), and its queued downloads carry on as ordinary automatic downloads. The admin card reads "Left from My List downloads" until nothing is left. Downloads: people's own first, then automatic, three per account.
- **AirPlay from an iPhone.** Sending a film from an iPhone to an Apple TV on a server with sign-in no longer plays only the sound: the iPhone now hands the TV an address it can open as soon as an Apple TV is in reach. With subtitles on, the TV gets a full description of the picture; "Playing on the TV · No picture there?" switches the TV to a copy any Apple TV plays, and a TV that refuses steps down one thing at a time (subtitles, a fresh link, a plain H.264 copy) before saying so. Stopping AirPlay resumes on the phone where the TV was.
- **No more freezes and restarts on an iPhone.** On a slow line the iPhone's own player no longer drops to a 480p/720p re-encode because of a rule meant for other browsers; a hiccup is retried in place (up to three times) instead of starting a full re-encode from 0:00; a stall recovers by itself (a nudge at 20 s, a reload at 45 s, a message at 90 s); none of this happens while AirPlay is on.
- **Search that doesn't give up.** A catalogue answer that came in late no longer showed "No results" (and then the film on the next try): search keeps your library's matches on screen, says "Still searching…", tries once more by itself, and if the catalogue still can't be reached says "Couldn't reach the catalogue — try again" (or "…there may be more." under what it did find) with a Try again button. A pause while typing no longer counts against the catalogue, so a few slow answers can't make every search and title page fail for half a minute; an empty answer made while a fallback was down is no longer remembered for an hour. Spoken searches go the same way.
- **No more "slow connection" when Aurora opens.** The speed check measured each download alone while the page was loading everything at once, so a good line read as slow. It now counts overlapping downloads together, leaves out the server's own time, waits for a quiet page, and only calls a line slow once it has stayed slow for 20 seconds; the message at entry is gone — you are told only when a film has to start at a lower quality, once per visit.
- **Aurora TV 5.5.0:** Get another version (title page, an episode's hold menu, the player's Help menu), cinema-copy marks and the "This is not the real release" question on Sources and in Get another version, "Not out in good quality yet" on the title page, My List only adds; ★ BEST and one-press Play never take a pre-release copy or a release reported bad here; Search keeps going on a slow catalogue and says when it couldn't reach it, with Try again.

## 1.9.3 — 2026-10-20

- **Save offline on a phone, everywhere.** On phones and tablets, the episode card, the title page, the season bar ("Save season offline") and the sources sheet now save a copy inside Aurora — with the size picker, progress, and playback with no connection — instead of handing the raw file to the browser (on an iPhone that landed in Files, often as a file the phone can't play). Computers keep both.
- **Saving no longer sticks on "Preparing on the server".** Your own save never waits behind a copy the server makes ahead of time: repackaging (Original) starts at once, and your request goes before any made-ahead copy. A save that does have to wait says why, with a moving bar and Cancel.
- Saves in progress show first on My downloads and On this device, with a live bar; the episode card shows the percentage, then a tick. Episode buttons on a phone are bigger to the finger.
- Server: a failed offline copy can be asked for again without a restart, and a copy the clean-up removed is made again instead of failing.

## 1.9.2 — 2026-10-20

- On a phone with no TV on, the episode's Download to this device button no longer sits on top of a Play on TV button that should have been hidden.

## 1.9.1 — 2026-10-20

- On a phone, an episode you have on disk shows its three buttons side by side again: Download to this device, Play on TV and Watched. With a TV on, the Download button had slipped under the Watched tick and couldn't be pressed.

## 1.9.0 — 2026-10-20

**The TV round: picture, sound, your phone and your voice.**

- **The screen follows the film.** In the Aurora TV app, a film made at 24 frames a second now plays at 24 (and 25, 50, 59.94 the same way), so slow pans glide instead of stuttering. The TV switches its refresh rate while the film plays and back when you leave; Settings → Picture and sound → Match frame rate turns it off (on the website: Settings → More settings → On the TV).
- **Dolby sound, as it is, and fewer server copies.** Each TV and browser tells the server what it can play, and the server decides once for both: films the device decodes play straight from the file, Dolby Digital, Dolby Digital Plus and DTS go to the TV or soundbar as they are (5.1 kept instead of made stereo), and only what the device can't play is copied or converted. On the house's files that is every film direct on the TV instead of about half. Surround sound → Stereo only keeps everything stereo.
- **Night mode and dialogue boost**, in the player's ⚙ → Audio and in Settings → Sound, on the website and the TV: night mode brings loud bursts down and quiet voices up; dialogue boost makes voices clearer. Per person, on every screen. Not on iPhone, iPad or Safari (Apple's player keeps the sound to itself), and greyed on the TV while the sound is passed through to a receiver.
- **Subtitles your way.** Size, text colour, background (none, shadow, outline, box), box opacity, weight and position, chosen once for the person and shown the same on the TV and every browser — Subtitles → Subtitle style in the player, with a live sample, or Settings → Subtitles. Website subtitles are now bold by default, like the TV's.
- **Your phone is the remote.** A phone signed in to the same profile lists your TVs (and computers): swipe to move, tap for OK, a D-pad, pause, ±10/±30 s, scrub, subtitles and their timing, audio track, next episode, volume. **Play on TV** on title pages, episodes, the hold sheet and in the website player hands the film over at the same second with its subtitles and dub. An admin switch lets grown-ups steer the household's other TVs.
- **Search by voice.** The microphone in the website's search field (Chrome, Edge, Safari) and Voice on the TV's Search or the remote's microphone button: say a title in Hebrew or English — commands, "season two episode three" and spoken numbers are understood, and Hebrew names are looked up for their English title.
- **Home opens at once.** Home appears straight away with what you saw last time, on the website and the TV, and fresh news slips in without moving the row you are looking at.
- **Smoother on the TV.** Holding a direction glides through shelves and grids at an even 15 steps a second and stops where you let go; the words and bars on cards are drawn by the TV itself and come back after you leave a shelf; no card turns up late at the end of a row; the title page scrolls back up when you go up to its buttons; the billboard title has no faint box behind its shadow; changing the TV's display size or font while Aurora runs no longer leaves cut-off labels.
- My downloads (website and TV) tries again by itself after a failed read and says so ("Couldn't load your downloads — trying again…"), instead of "Nothing downloading yet" until a reload. A kids profile's empty Home says "Nothing for this age here yet". Names from the catalogue no longer show "&apos;" and similar codes.
- Fixes: in the classic look on a phone, Home, Movies, Shows, My List and Search moved to a tab bar at the bottom (My List and Settings were cut off at the edge), the player's dock now fits on two rows (Picture in picture and Fullscreen were cut off) and the subtitle and settings menus stay inside the screen. Going Back while a title page was still loading could leave two screens on top of each other. Switching between profiles no longer makes requests the kids lock refuses. The photo viewer in a person's sheet no longer jumps back a photo on a slow phone. An admin's ticked episodes and open folders stay when the library changes underneath, and deleting a file the server is still reading waits for it instead of failing. Resync accepts the subtitle however the player names it.
- Server: a helper process (an encoder, a copy) that is stopped while the computer is busy now ends at once instead of holding its files and memory for up to a minute and a half.
- **Aurora TV 5.4.0** (checked on the Mi TV, also with sign-in required): all of the above on the TV, plus: Play on TV while Aurora is in the background says "open it there" at once instead of starting the film later by itself; each phone gets its own "Controlled from …" note; the remote's search button starts listening; a Hebrew title said to the TV's own search is looked up like one said in Aurora.

## 1.8.2 — 2026-10-19

- **"On this device", redesigned.** Drop (or pick) many films, episodes and subtitle files at once — or a whole folder — and they become a small library of your own files: one card per title with a picture taken from the video, a clean title (release tags removed, year kept), length, size, subtitle languages and a progress bar. Episodes are grouped by show and season, and Next episode / Up next in the player goes to the next file.
- **Subtitles find their video by themselves**, by name ("Film.he.srt", "Film.Hebrew.srt", "Film.en.forced.srt"), by episode code (S01E02, 1x02, עונה 2 פרק 5) or by being the only subtitle next to a video; any left over can be attached to a video by hand. Languages are read from the file name or from the text itself.
- Files a browser can't play are marked on the card before you press Play, and say why.
- The list stays after a reload: in Chrome and Edge the files reopen (after one press to allow it, if the browser asks); in other browsers you pick the file again and it carries on where you were.
- The page now looks like the rest of Aurora, in both looks, with a large drop zone and the same card grid as Movies and Shows. Nothing is ever uploaded.

## 1.8.1 — 2026-10-18

- **Fix (use this instead of 1.8.0):** in 1.8.0, a program other than the server that loaded Aurora's code next to a running server — a test run, a tool — could write its own copy of the profiles over the household's file when it finished. It happened once on the house server tonight and was restored from the automatic last-good copy with nothing lost. Now the running server owns its data folder: no other process writes there while it runs, and loading Aurora's code no longer prepares a write by itself (the one-time tidy-up of leftover profile data is done by the server at start-up).

## 1.8.0 — 2026-10-18

**A faster, steadier server on the same hardware.** Measured with simulated households browsing and watching on the real library, against 1.7.2: the server no longer freezes while it saves (time spent frozen went from about 0.4 s a minute to none), writes about 500 times less to its data folder (6.3 MB a minute → 12 KB), uses less than a quarter of the processor for conversions and 40 % less overall, answers its slowest page requests about a third faster and its health checks three times faster — and no request from normal use was refused.

- **Saving no longer stops the server.** Watching no longer rewrites the whole profiles file every few seconds: progress goes to a small journal (written at once on start, pause, seek and stop, otherwise every 30 seconds), and every save happens in the background. After a power cut you may lose up to 30 seconds of where you were in a film; a normal restart loses nothing. Leftover data of deleted profiles is moved to a file of its own (nothing is lost).
- **The library check runs in the background** and a restart shows your library at once; a check that finds nothing new rebuilds nothing. Title information from the catalogue is answered from memory while it refreshes, and blurred previews are only made for what a screen shows.
- **More people can watch at once.** On a spinning disk, films played as they are now take turns reading in larger pieces — about 45 people at once instead of about 13 before anything stalls; SSDs keep reading the old way. TV streams no longer copy the whole film ahead of the viewer, finished stream folders are removed in the background, a pause and resume reuses what was already made, and damaged stretches of a file are bridged instead of stopping playback.
- **The graphics card is used when it helps**: with a working NVIDIA card, conversions run on it (15–90 times less processor work; under load all viewers started where the processor turned some away), falling back to the processor for HDR or on any failure. Admin → Server → Encoding shows which is used and why.
- **Conversion limits count only the processor cores the server may use** (containers, virtual servers, process limits), and a small machine picks lighter settings by itself.
- **Outside services can't slow pages any more.** Every call to a catalogue, subtitle or picture site has a time limit, and a site that keeps failing is skipped for a while; a page waits at most about 2.5 seconds (the answer still arrives for next time). Pictures from a site that hangs no longer hold Home up for a minute.
- **Protection against floods**: expensive searches and lookups are limited per device, far above heavy normal use (a simulated heavy user made 129,682 requests in 10 minutes and was never refused); stuck and idle connections are closed in time; one device can no longer grow the server's memory.
- **Admin → Server → Health** shows request times per area, freezes, memory, active work and failing outside sites, and the server checks its settings at start-up.
- Logs are capped (150 MB); an old large log is never deleted by Aurora — admin shows it with the command to remove it.
- Torrents: no new caps of any kind.

## 1.7.2 — 2026-10-18

- **Play a file from this device.** On the website, "On this device" (in the profile menu and under My downloads) lets you pick or drop a video from your computer or phone, with subtitle files if you have them (.srt, .vtt, .ass — Hebrew in any common encoding, right to left), and watch it in Aurora's player: subtitles above the timeline, the timing buttons, fullscreen, and it remembers where you stopped. Nothing is uploaded — the file never leaves the device. It works offline too, even when the server can't be reached at all. If the browser can't play a file (for example HEVC video, or AC-3 sound in some browsers), it says why instead of breaking.
- **"On this device" shows what you saved for offline viewing** while you're online too, with sizes, Remove, and playback from the saved copy — and saves in progress show queued, preparing, the percentage and speed, failed with Retry, or interrupted with Resume, even after you leave the page or reload.
- **Packs are no longer held back.** A season or collection pack is now ranked like any other source on quality, seeders and size, can be the ★ BEST pick, and is used by smart downloads and when a second source is tried.
- **At most 3 downloads running per account at once.** More can be queued — they start as the account's earlier ones finish, and say so ("Queued — starts when one of your 3 running downloads finishes"). The admin's "Start now" is not counted. The number is the setting `maxDownloadsPerAccount` (0 = no limit).

## 1.7.1 — 2026-10-18

- **Resync really syncs.** The Resync button in the subtitle menu now listens to the film and lines the subtitles up with what is actually said — one shift, a frame-rate correction, or, for subtitles made for another release, a correction in parts so they fit the cut you downloaded. It takes 5–25 seconds while the film keeps playing, says what it did ("Moved 0.5 s later", "Matched to this release in 3 parts", "Couldn't match — kept as it was"), and every device gets the corrected version. Your files are never changed. The ±0.5 s buttons still fine-tune on top, and the website can go back to the file's own timing.
- **Downloaded subtitles are synced automatically** in the background (Hebrew first), whenever the match is clear.
- **★ Matches this release.** Each language's best subtitle for the copy you are watching gets a gold star — the one inside the file when it is good, otherwise the downloaded one that fits best — and it is the one that comes on by itself.
- Deleting a profile in admin now signs all its devices out at once.
- Admin → Server → Updates has an **Install dependencies** button next to Restart Aurora, so an update is Pull, Install dependencies, Restart.
- The TV's faster start-up (measured on a TV: up to 5 seconds sooner on slow lines) is now the default.
- **Aurora TV 5.3.0** (checked on the Mi TV, also with sign-in required):
  - **Smoother.** Rows, Home and the side menu are drawn by new native code, and cards are recycled as you scroll: on the Mi TV janky frames while scrolling Home fell from 4.6 % to 1.6 % (and from 10.5 % to 3.6 % in a heavier test), and long frames while holding a key from 543 to 43, using less memory.
  - **One press to play**: Play on a title or on Home's billboard starts the best source straight away — streaming while it downloads if it isn't on disk yet — with your subtitle on.
  - **Subtitles**: named by language, matched to your copy with the ★, Resync that listens to the film, timing remembered per title, shown above the progress bar, no longer drifting ahead after a resume. One profile turning subtitles off no longer turns them off for everyone on the TV.
  - The settings menu in the player and every other popup fit the screen and scroll.
  - **Swipe your taste** on the TV: ← Not for me, → or OK Love, ↓ Haven't seen.
  - Downloads say who started them; leaving a film frees the server at once; a busy server is waited out instead of showing an error; Up next knows about an episode that arrived while you were watching; Back from a title page returns to the card you pressed.
  - Fixed: a crash in the side menu on kids profiles, Back doing nothing with one player opened over another, and a title picked from the Android TV home screen opening Home instead.

## 1.7.0 — 2026-10-17

- **Subtitles are named by language.** Many films and episodes carry subtitle tracks with no language tag, which showed as "Track 1", "Track 2". Aurora now works out the language from the subtitles themselves (75 languages) and names them "Hebrew", "English (SDH)", "English (Forced)" and so on; the audio menu gets proper names too. The first time the server starts it re-reads every file in the library once, quietly in the background.
- **Subtitles in sync, especially in Hebrew.** Most out-of-sync subtitles were downloaded files made for a different release of the film, taken in whatever order the provider returned them — some measured nearly a minute off. Aurora now ranks them by how well they match your copy, corrects frame-rate drift, and lines them up against the film's own subtitle track when there is one. Your files are never changed; the corrected version is what plays. Films whose clock starts late, and resuming on the TV and on an iPhone, no longer put subtitles seconds ahead.
- **The subtitle timing buttons are remembered** per title and track, on the website and the TV, and Reset clears them. On a phone the confirmation no longer covers the buttons.
- **Subtitles sit above the timeline** when the controls are showing, instead of hiding under it (Chrome ignored the setting the player relied on). They are also a little bigger on phones.
- **AirPlay.** An AirPlay button appears in the player when an Apple TV is nearby; the Apple TV gets a stream it can play, with subtitles in its own menu, and the film carries on from the same moment. It works on servers that require sign-in through a link that opens that one film's stream only and stops when you sign out. (Not yet tried on Apple hardware — tell us how it goes.)
- **Swipe your taste.** "Pick titles you love" is now one card at a time: Love, Not for me, or Haven't seen — swipe, drag, arrow keys, or the remote on the TV — with Undo. The cards adapt to your answers. "Not for me" gently steers recommendations away from titles really like it. Your old list is under "Edit list".
- **Up next arrives at the end credits**, now read from the picture itself (scrolling names, credit cards, the picture shrinking to one side). On some shows Up next used to appear about a minute early; it now lands within a second. The reading runs once per episode in the background and never while someone is being transcoded for.
- **The actor and director sheet** no longer piles posters, labels and long titles on top of each other on phones.
- **Search, Movies and Shows grids** fill the width with three columns on any phone (some phones showed two widely spaced columns).
- A second press on an episode whose sources are already showing keeps the list instead of reloading it.
- **Admin: "More than one copy".** Titles that exist more than once on disk — two qualities, two folders, an episode downloaded twice — are listed together with quality, size, release and who started each, and a specific copy can be deleted (the last copy needs DELETE typed; a copy someone is playing cannot be deleted). Deleting one copy no longer takes the other copy's subtitles with it.
- **Downloads never overwrite.** A second download of something already on disk lands next to it as "Name (2)" instead of replacing it — before, it could even replace a file someone was watching. Files appear in the library only once complete. Every delete, manual or automatic, now waits for a file nobody is playing.
- For the TV app (from its next update): settings and other popups fit the screen and scroll; one press on Play plays the best source straight away with your subtitle; Downloads say who started them; leaving a film frees the server at once; a busy server is waited out; and new smoothness work that can be switched on per TV from the server.

## 1.6.100 — 2026-10-11

- **The Home hero is sharp on a phone.** Held upright, a phone's hero (and a title page's header) is the poster, and it was painted from the catalogue's card-sized poster, 300 pixels wide, stretched over the whole screen whatever the connection. The small one still appears first; the large one (780 pixels wide, the biggest the catalogue has) replaces it at once, without waiting for you to be still. On a slow line or with data saver on, the small one stays, as before.

## 1.6.99 — 2026-10-11

- **Downloads say who started them.** On the website's Downloads page, a download someone else started shows "Started by <name>"; on the admin page every download, waiting, in flight or finished, carries "by <name>". It is the person's name only; nothing else about them travels. (The TV app shows it from its next update.)
- **The admin page on a phone no longer shrinks into a narrow column.** Anything wider than the screen (the healer's bar strip, a wide table inside a grid, a long device name) made the phone zoom the whole page out; now nothing can widen the page, long words wrap, and wide number tables scroll inside their own box. The Sign-in switch on People sits in the flow instead of riding over the cards while you scroll, with its three choices spread across the width.

## 1.6.98 — 2026-10-11

- **Aurora TV 5.2.0.** Checked on the Mi TV, including once against a server that requires sign-in.
- **A brighter Home.** The big picture at the top is no longer dimmed all over: only the corner behind the words is darkened and the words carry a soft shadow, so the picture shows as it was shot and the text stays readable on bright scenes. The score's star is gold and its number silver.
- **Smoother rows.** A row keeps only the cards near you alive and fetches the next pictures ahead of you; holding a direction along a row no longer shows a row of empty cards. Home opens its first rows sooner, and a long list of small slowdowns found by measuring on the TV is gone.
- **The side menu no longer opens by itself** when you arrive at the left edge with one press.
- **Actors and directors:** pressing a name in X-Ray opens that person's page over it — their photos and titles — and a press on a title adds it to your list.
- **Search, More like this and Next episode match the website**, and your settings follow you from device to device.
- Skip recap, "Still watching?", recovery from a stalled stream, and a "sources" choice on a title, as on the website.
- When the server is busy starting a film the TV waits and tries again instead of showing an error; when the library changes it refreshes once, quietly, and never during a film; after a server restart it reconnects by itself.
- The picture on Aurora's "Continue watching" card on the Android TV home screen now loads on servers that require sign-in.
- Away from home the TV tries nufurora.com first, so it connects faster.
- Being signed out or removed by the admin, and a forced password reset, are handled on the TV as on the website.

## 1.6.97 — 2026-10-11

- Fixed from the server's own log: on a Linux server, a film that had to be repackaged for an iPhone or Safari (HEVC video, or a second audio track) failed to start ("Remux failed … Could not write header"). It starts now.
- A download source that found nobody to download from is no longer logged as a crash of the server.
- A device that hangs up in the middle of sending a request, and a cached picture cleared at the moment it was asked for, are no longer logged as errors.
- A picture the catalogue does not have is logged once instead of once per screen that asks for it again.
- The start-up notice about a public address now says whether sign-in is required instead of claiming there is no authentication.
- `keeper.js` with an option it does not know prints its help and stops instead of starting a second server.

## 1.6.96 — 2026-10-11

- **The website opens much faster on a phone and on a weak line**, and looks exactly the same (before-and-after screenshots match pixel for pixel). On a slow phone with a slow-3G line, a first visit reaches a usable Home in about 3.3 s instead of 12 s, and a repeat visit in 1.3 s instead of 3.1 s; on a 1.5 Mbit/s line, 1.5 s instead of 3.7 s. What changed: the first screen's needs go first and everything else waits for it; the questions the app asks at start-up go out while its code is still arriving; the code travels at half the size; and the offline copy of the app no longer downloads everything a second time.
- A request that never answers now gives up: a stalled Home ends in "Couldn't load the library — Try again" instead of an endless skeleton, and a stalled history read no longer leaves a blank page (progress is not saved over a history that could not be read, as before).
- **Screens you leave are let go.** Title pages, Search, the grids and the player each stayed in memory after you left them, so a long session got heavier with every page; they are now released.
- Episode pictures come through Aurora's own picture cache instead of straight from another site.
- For whoever runs the server: run `npm install` after updating (the smaller code needs one new optional package; without it the site still works, with the code served as written).

## 1.6.95 — 2026-10-11

- **Films and episodes start sooner on the website.** Pressing Play now asks the server for everything at once instead of one thing after another, the server has the first seconds ready while you are still on the title's page, and the picture appears while the first piece is still arriving. On a fast line to a distant server a typical start went from about 3.7 s to under 1 s; on a slow line most starts are now between half a second and two seconds.
- **A thin line no longer means a long wait.** The player used to pick a quality the line could not carry, give up and start over, sometimes for a minute or two. It now remembers how fast this device's line was, starts at a quality that fits, and steps up from there.
- MP4 files whose index sits at the end of the file start without first downloading the film's tail.
- Resuming goes straight to where you stopped instead of starting at the top and jumping.
- Leaving a film tells the server at once, so the work it was doing for you stops and the next person is not kept waiting. Only your own film is stopped — never someone else's.
- When the server is full, the player waits a few seconds and tries again instead of showing an error.
- The TV app carries the same groundwork from its next update (its start-up tuning stays off until it has been measured on a TV).

## 1.6.94 — 2026-10-11

- **The server does much less work for the same answers**, which matters most on a small PC. Composing Home takes about a sixth of the processor time it did (341 → 55 ms on a two-core test machine with a 1,260-title library); search about half; pictures, video ranges and playlists a third less each. With five people watching, the slow tenth of Home loads went from 226 ms to 57 ms.
- Adding many new files no longer freezes the server while they are examined: 300 new files used to hold everything for 18–30 seconds; now nothing waits.
- An idle server wakes far less: the ten-minute library check reads each folder once, apps are no longer told "the library changed" when a check found nothing new, and the intro pass stops re-examining episodes it already knows it cannot analyse. Idle processor use is down about 40 %.
- Start-up is about a second quicker, and the HDR speed test (12 processor-seconds at every start) is remembered instead of repeated.
- The actor and director sheet: the photo counter no longer starts empty, and pressing an arrow the instant a photo opens is not lost.

## 1.6.93 — 2026-10-11

- **A keeper for the server.** `start-aurora.cmd` now starts Aurora under a small keeper that starts it again when it crashes or stops answering, keeps the log, and gives up politely (one alert, then a retry every 15 minutes) when it crashes five times in ten minutes. Admin → Restart works through it and takes about a second; on a server nothing is keeping, Restart now refuses with a sentence instead of stopping the server for good. To start with Windows: `deploy\windows\install-keeper-task.ps1`; on Linux: `deploy/linux/aurora.service`. docs/operations.md has the steps. `start-aurora.cmd --bare` is the old behaviour.
- **Stopping cleanly.** On a stop or restart everything is saved, apps are told to come back, answers in flight get a few seconds to finish, and helper processes are ended.
- **A damaged file can no longer become an empty household.** Saves are written through to the disk and retried when Windows has the file locked. Each store keeps two last-good copies; a file that is missing, cut short or the wrong shape at start-up is restored from the newest good copy, then from the newest verified backup, and the admin is told once what was lost. If nothing good exists for profiles, sign-ins or settings, Aurora goes into a safe mode that never overwrites the damaged file and says what to do (Admin → Actions → Data safety).
- Backups: an optional second location on another disk (`backupMirrorDir`), a weekly restore drill that proves the newest snapshot can be read back, a warning when a snapshot suddenly holds half the profiles or history of the last one, and `node src/lib/backup.js restore-live`.
- **A library change no longer makes every device ask at once.** The server sends one message per burst of changes; the website waits a random moment (none on Home) and asks once; Home and the library list are kept and answered with "unchanged" when they are; heavy requests take turns so small ones are not stuck behind them, and a client that hammers gets "try again shortly". With 100 devices and one rescan, other requests waited at most 0.17 s instead of 2.6 s.
- **Background encodes stand behind the people watching.** Play-ready copies, intro detection and subtitle OCR run at the lowest priority on half the threads, wait while anyone is being transcoded for, and step aside when a viewer starts. A 1080p viewer encode beside a 4K copy ran at 1.5–1.8× real time before and 4× after.
- **The number of simultaneous transcodes follows the machine** instead of being fixed at 2: Aurora measures its encode speed once and counts what each job costs (4K and HDR cost more). When full, a viewer is offered a lower quality that fits, then a short wait, then "busy". Admin → Server → Encoding shows the reasoning and can pin a number.

## 1.6.92 — 2026-10-10

- **Search while you are still typing.** A half-typed word that happens to be the full name of some obscure film no longer pushes aside what you are obviously typing: "reach" now leads with Reacher from your library, then the films called "Reach". The rule: while typing, your library, trending and well-known titles that start with the letters lead (a well-known title one slip away too — "tory" finds Troy); once you press Enter, the exact name is strictly first as before. Well-known exact names ("Up", "Her", "Dune") lead either way.
- Suggestions know many more titles from the first letters: Aurora keeps a list of about 5,000 well-known films and series, so "du" offers Dune (2021) before the catalogue has answered. "se7" finds Seven.
- Fixed in the same day's release before it reached anyone: the actor and director sheet (1.6.87) stopped opening after 1.6.91's My List wording change. Its messages now read like the TV's ("Stars Between: Added to My List").

## 1.6.91 — 2026-10-10

- **A forced password reset really forces it.** Admin → People → Reset password now signs that person out on every device at once, and until they have chosen a new password nothing else works for them — not on a reload, not through an old tab, not through a saved link. The screen that asks cannot be dismissed; it offers "Set new password" and "Sign out". After saving, the device they used carries on signed in and every other device stays signed out. The new password must differ from the old one, and changing it still needs the current one (someone who has forgotten theirs needs the admin's "Set password"). People shows "password reset pending" until it is done. A profile with no password, and a kids profile, are signed out everywhere instead — there is nothing for them to reset.
- A device the admin signed out goes back to the sign-in screen on its next request, in every sign-in mode, instead of carrying on as a visitor.
- **Prepared offline copies are behind the sign-in wall.** With sign-in required, a copy prepared for saving to a phone could be fetched without signing in; it cannot any more.
- Kids profiles: a child can switch to another kids profile that is equally or more restricted without the household PIN, as on the TV. Anything less restricted, and every other profile, still asks.
- My List says the same on the website as on the TV: "Added to My List" / "Removed from My List" (with "— downloading the film" or "— downloading the first episode" when a download starts). If adding or removing fails, the button goes back and says so.
- The profile screen no longer lets you into a password-less profile when it could not reach the server to check — it says "Can't reach the server — try again."

## 1.6.90 — 2026-10-10

- **Aurora now hears about problems by itself.** With usage stats on, the website and the TV app report their own errors and warnings — a page that crashed, a request the server refused, pictures that failed to load (as one line: "37 pictures refused"), a player error, a TV app that ended without closing properly — grouped by what went wrong, with the app version, device model and screen they happened on. Admin → Insights → **App health** shows what is new since the last release, what is suddenly happening much more than usual, and what affects the most devices; anything can be marked known or ignored. A new problem on two devices (or twenty times in half an hour), or an old one at five times its usual rate, raises one alert.
- **Timings for the moments you feel**, measured the same way on the website and the TV: opening the app to a usable Home, pressing Play to the first picture, a search to its results, a title page to its content, a download from request to ready, and how long the server takes for its heavy answers — each with the change against the previous version, so a release that made something slower shows at a glance.
- **Most used**: which buttons and features are actually pressed on each app and each screen, and which have not been touched in 30 days.
- **What is never collected**: titles, search text or anything typed, names, addresses, and anything identifying a person — the reports carry no profile at all, and messages are stripped of such details on the device and again on the server. All of it stays behind the usage-stats switch, which the server itself now enforces: a batch from a profile that switched it off is dropped. Reports are sent only while the device is idle — never while you are moving about or starting playback. docs/analytics.md lists every item.
- The TV app sends the new reports from its next update.

## 1.6.89 — 2026-10-10

- **Search finds what you typed, first.** Type a title's exact name and it is the first card — it used to sit in the second or third row, because the page showed every library hit, then cached catalogue hits, then all films before all series, whatever matched best ("The Office" was the 14th card, behind thirteen films with "office" in the name). Now one list is ranked by how well each title matches: the exact name (ignoring capitals, accents, punctuation, a leading "the", and with or without the year), then names that start with what you typed, then whole-word matches, then near-misses and typos, then episode titles, then cast and directors, then the synopsis. A library copy and its catalogue twin are one card.
- **More to browse after the matches.** Under the accurate results there is a "More like …" row: the same franchise, the same makers and cast, and close neighbours of the top match — or, when you searched a person or a genre, their titles.
- **Suggestions rebuilt.** They start from the first letter, show titles you can actually open (the library first), and include people and genres with their own icons — "tom h" offers Tom Hardy, Tom Hanks, Tom Holland instead of unrelated films. No more padding with loosely related titles, and the top suggestion does not jump around as you keep typing.
- Search can now find an episode by its title ("pine barrens" → The Sopranos, S3 E11) and titles by a cast member's name.
- Recent searches are kept with your profile, so they follow you between devices, each with its own ✕ and a Clear. An empty search shows "Popular in this house".
- The TV app uses the same search from its next update (it used to match plain text in the library only).

## 1.6.88 — 2026-10-10

- **Recommendations that know more about titles and about you.** Aurora now keeps a record of each title beyond its genres — its themes and moods (108 of them: heists, slow-burn mysteries, courtroom dramas, found families, dystopias…), who made it and who is in it, its franchise, and which other titles people who liked it also liked — and it reads more from what you do: finishing a film, binging a series, coming back to rewatch, following a show, adding to My List, dropping something after the pilot, or removing it from Continue Watching all count, with recent weeks weighing more than last year. It also looks further afield for candidates: the neighbours of your favourite titles, other work by the makers you return to, and more of the themes you like, not only this week's trending list.
- Home gets rows that say why: "Because you finished …", "More heists & capers", "From the director of …", and "Something Different" for a deliberate step outside your usual. Nothing you have watched appears in them, nothing repeats between them, and the mix follows your own proportions instead of piling up one genre. A new profile starts from its Settings picks and from what the rest of the house has liked.
- "More like this" is now the same on the website and the TV app (the TV used a plain genre list), ordered for the person asking.
- The title records are collected a few hundred a day from TMDB, so the new rows get fuller over the first few days after this update.

## 1.6.87 — 2026-10-10

- **Press a person, see their work.** On the website (phone and desktop), pressing an actor or the director — in X-Ray or in the cast line of a title page — opens a sheet on top of what you were doing instead of jumping to search: a few portraits of them, a short biography, and their films and shows, the ones already in the library first. Pressing a title adds it to My List (the card shows a tick; press again or use Undo to take it off); "Details", a long press, a right-click or the I key opens the title's page instead. It works over a film, in fullscreen too, and the film stays as you left it. A kids profile only sees titles it is allowed. Photos and filmographies come from TMDB (IMDb offers no way to fetch them); the sheet links to the person's IMDb page. The TV app gets the same sheet with its next update.
- **My List downloads wait their turn.** A download that started because someone added a title to their list is now the lowest priority: it starts after every other download, and while anything else is waiting or downloading it goes on hold, keeping what it already has, and carries on by itself about a minute after the queue is quiet. Downloads people ask for come first, then next-episode and followed-show downloads, then My List. Held downloads show as "On hold" with their progress; Admin → Downloads has "Start now" for them, and a setting to let them run alongside other downloads whenever a slot is free instead.

## 1.6.86 — 2026-10-10

Fixes on the website and the server, from a side-by-side check of the website and the TV app.

- **Pairing a TV by typing its code works.** The TV says "open nufurora.com/link and type this code", but that page had no place to type it. It has one now. Ten wrong codes from one address in fifteen minutes pause lookups from that address for a while.
- **A forced password reset is asked for** after every kind of sign-in when sign-in is required (it was only asked at the profile wall).
- **"Sign out everywhere else" reaches the other devices at once** — it was announced to every device of every profile and acted on by none; now only that person's other tabs are told, and they return to the sign-in screen. A tab that signs in also joins the live connection straight away (it used to miss live updates until a reload).
- **Notifications follow the person using the browser** — on a shared browser they stayed with whoever switched them on first. Signing out withdraws them.
- **The website goes to the sign-in screen when sign-in is switched on mid-session**, instead of failing request by request.
- **The player never saves progress over a watch history it could not read**, so a failed read cannot reset a title to the beginning.
- The AI page forgets its last answer when the profile changes; downloads catch up when the connection returns; the password sheet says why an unlock failed (too many tries, locked by the admin, no connection) instead of "Not quite"; two pieces of wording corrected.

## 1.6.85 — 2026-10-10

- **My List downloads.** Adding a film to your list downloads it; adding a show you have not started downloads its first episode (a show you are already watching is left to the next-episode downloads). The website says so when you add it ("saved for later — downloading the film"). A copy nobody has watched after 14 days is marked stale and offered first under Admin → Free up space → Suggest what to delete; after 21 days it is deleted by itself, and the title stays on your list to stream. Watching it at any point keeps it. Only copies fetched this way are ever removed — never something downloaded by hand. Two people adding the same title is one download; a kids profile never fetches something over its limit; each person starts at most 5 a day. Admin → Downloads → "My List downloads" has the switch, the day counts and a Keep button per copy. The TV app shows the same from its next update.

## 1.6.84 — 2026-10-10

- **Aurora TV 5.1.31 — pictures are back on TVs signed in to a server that requires sign-in** (Zev's report from a Chromecast: "Photos on home, movies and shows tabs are not working at all"; the server log showed every picture request arriving with no session at all). The cause was in React Native itself: on Android this version only passes a picture's request headers along when the source is written as a list, and every picture in the app passes a single source — so the TV's sign-in never travelled with its picture requests, and a server in sign-in-required mode refused each one. The app now carries a one-line patch to React Native that forwards them. Checked on the Mi TV against a server in sign-in-required mode: Home, Movies and a title page load their pictures, with no refused request in the log. **Every TV needs this update.**
- With sign-in required, the server was also refusing its own requests for the soft placeholder pictures (the "blur-up" shown while a cover loads), so nobody got placeholders and the log filled with refusals. It now recognises its own requests.

## 1.6.83 — 2026-10-10

- The healer names a failing file correctly whichever system wrote its path: a Windows path in the log was shown whole on a Linux server instead of just the file's name. (This was also why the automatic checks on GitHub had failed on every push since 1.6.73.)

## 1.6.82 — 2026-10-10

- For the TV lab's artwork test: the server can hand a pre-blurred picture out as WebP when a client asks for it (`?blur=…&fmt=webp`, about a third of the JPEG's size). Nothing asks for it yet — every app gets exactly what it got before.

## 1.6.81 — 2026-10-10

- **The hero is sharp on a desktop screen** (elia: "on web the hero always has low res photos"). The website never asked for a backdrop wider than 1280 pixels, whatever the screen — and the billboard draws it about 2100 wide on a 1080p monitor, more on a scaled laptop or a retina display, so every hero was a 1280 picture stretched by half again. The "sharper picture when idle" upgrade had the same ceiling, so it never helped. The site now asks for the width the hero is drawn at, up to the 1920 the artwork comes in; the server gained 1600 and 1920 steps so that arrives as a WebP rather than the 0.5–1.3 MB original. Title pages and the screensaver get the same. A slow line or Data saver still gets the small picture first, and phones ask for what they always did. Website only — the TV app is untouched and receives exactly what it did.

## 1.6.80 — 2026-10-09

- **Aurora TV 5.1.30.** In the open menu the logo lines up with the rows (elia). The menu's rows are no longer focusable while it is shut: at a cold start Android's first focus search could land on them before the home page had drawn, and the menu came up open on its own.

## 1.6.79 — 2026-10-09

- **Admin → Insights shows the TV's frame timings.** Each screen's p50 / p90 / jank as the Android TV app measured them, one row per app version and per implementation (which components draw natively), beside the boxes that reported them — model, Android level, RAM, heap, GPU, and why a box ran its low-memory economies. "Copy stats" carries the same two sections. This is the evidence base for the native-rendering work (`docs/native-rewrite`, P0).

## 1.6.78 — 2026-10-09

- **Aurora TV 5.1.29.** The rail's logo mark is smaller (28dp closed, 36dp open) and optically centred over the section dots — the beam's weight is on its flat side, so a box-centred mark read as standing left of them (elia).

## 1.6.77 — 2026-10-09

- **No pictures on a TV, fixed on the server** (elia, from a HOT Streamer on nufurora.com: "No cover photos anywhere", every `/img/…` answered 401). The sign-in wall read the browser cookie first and stopped there; a TV carries a cookie from an earlier unlock or login *and* its stored session in the X-Session header, and once the cookie's session had been revoked (an admin kick, a later unlock replacing it) the dead cookie shadowed the live header on every request. The wall now takes whichever of the two is alive, and signing out revokes both. A refused request is logged once a minute per path (`[auth] 401 … cookie=dead x-session=live`) so the next such report reads straight off the log. No TV update needed for this one.
- **Aurora TV 5.1.28.**
  - Trailers from YouTube play again on the box. Three things stood in the way, all seen on the Mi TV: Google's abuse wall answered the resolver's Firefox user agent with a "Sorry…" page (it presents itself as Chrome now — replayed from the same network: Firefox 403, Chrome 200); the web player call still gets that page now and then, so the resolver also asks as the iOS app; and the whole extraction (several calls plus the player cipher run through a JavaScript interpreter on the box) takes 10–20 s on a Mi TV, so the 15 s limit cut most of them off — it is 30 s, and a page starts resolving the moment it opens, so the Trailer button plays at once. Apple's trailers were never affected.
  - The show page: LEFT from the Play button or the first action opens the menu instead of doing nothing (DorM). Play on an episode that is not downloaded says so right under the button — "Getting sources…", "Downloading · 34%", "Ready" — instead of a toast far away, and the episode card's download state clears within seconds of a cancel from the site or admin, with or without the live socket.
  - A new episode that finished downloading shows up on the Android TV home screen's Aurora channel as "New: Silo S3 E5" and, when the switch in Settings is on, as a TV notification (DorM's idea).
  - Marking a season watched no longer starts smart downloads for it, and "mark unwatched" gives every episode back the position it had (one request for the whole season, with a restore of what was there). The same mark route serves the website's Watched buttons.
  - The rail's logo is the bare Beam mark, as on the site — no tile behind it (elia).
  - The NEW badge on cards is smaller.
  - Trailers on the hero stop when the menu opens; Surprise me returns focus to its button on BACK; the AI page's off state answers LEFT and a press with a hint; the subtitle timing row no longer wraps; "Settings" is labelled in the rail.

## 1.6.76 — 2026-10-09

- **Aurora TV 5.1.27.** The AI page's cards are wider (six to a row instead of eight) so the title and the reason read from the sofa, with three lines for the reason. A card whose picture fails to load now tells the server why (the route, the size asked for and the player's own error text), as a client error in Insights → usage — so a TV with no pictures in someone else's living room can be diagnosed from the admin page.
- The server logs an artwork request that fails (`[img] …`) instead of answering a silent 502 or 404.

## 1.6.75 — 2026-10-09

- **Aurora TV 5.1.26: the AI page gets out of the way once it has answered.** When the picks arrive, the mood field and the What / Era / Length dials fold to a single line ("a clever thriller · Movies · Any era · Any length · Change") and the picks take the screen. Moving up onto that line opens the controls again with the search bar ready; moving back down into the picks folds them.
- For testing the pages that show the recommender's picks without spending anything: `AURORA_AI_MOCK=1` in the server's environment makes the recommender answer a fixed list. Never set it on a real server.

## 1.6.74 — 2026-10-08

**Aurora TV 5.1.25 — smoother on weak boxes, honest on a bad connection.** Tested on the Mi TV, including through a deliberately slow line (0.9 Mbit/s, a quarter-second of lag).

- **Covers that never showed on a slow connection** (elia: "only the names"). Two real causes, both fixed. Every picture was fetched at full size and shrunk on the TV — posters, backdrops, episode stills now come from the server at the size they are drawn, about ten times smaller, through the server even for catalogue titles. And the server dropped an idle connection after five seconds, which on a laggy link cut a picture off just as the TV reused it; it now keeps connections for over a minute. On the throttled line every cover of the Movies grid is in within three seconds, where before Inception, Jolt and Knives Out stayed blank for good.
- **A screen no longer freezes waiting for the network.** Requests had no limit at all; a stalled link left a screen waiting for minutes. A request now gives up only when the connection is actually dead (no answer for 45 s, or silence for 30 s while one is coming) — a slow answer that is still arriving is left alone.
- **Wrong screens on a bad line, fixed.** Movies and Shows said "Nothing matches" or "0 to stream" when a request failed; now they say the load failed, retry by themselves three times, and offer Retry. A failed page no longer ends scrolling. The downloaded shelf never appears empty while the list is still coming. A film that could not load offers Retry and says whether it was the server or the title. A library file that shows nothing for 25 seconds gets a card: keep waiting, lower quality (a 480p encode from where you are), or back.
- **Smoother.** Confirmed in the library's own source: this version of React Native TV asked the system about accessibility services on every single animated frame; that call is now answered from memory. The hero's blurred backdrops are blurred on the server instead of on the TV, three times per rotation. The trailer no longer forces the whole screen to be redrawn on every video frame, and the trailer player is dropped the moment a trailer ends instead of living on under the film. Several full-screen layers nobody could see are gone. Card shading is a picture instead of a vector drawn per card. Measured on the Mi TV: memory from 363 MB to 309 MB, graphics memory from 156 MB to 95 MB, and the app draws 34 frames in 15 seconds while a trailer plays instead of 364.
- **The TV knows what it is running on.** A native module reports memory, GPU and frame stutter per screen to the server (usage events), and a low-memory box gets a lighter player buffer and emptier image caches without looking different.
- **Remote: one press, one move.** A touchpad remote sometimes registered two steps for one swipe (elia). The app now acts once per press, and the native side drops a repeat of the same key within 110 ms; holding a key to scroll still works.
- **Left on the hero's button opens the side menu**, as everywhere else. Right on the last button still turns the slide.
- **Trailers play inside Aurora.** The TV handed trailers to the YouTube app, which on some sets opens YouTube's home page instead. "Open in YouTube" stays as a button. The hero trailer starts after 4.5 s.
- **The AI page, redesigned:** an explanation of what it does, the controls grouped as What, Era and Length with icons, a compact grid that fits about eight picks per row, and Try again now gives a different list instead of the cached one.
- **Server:** `?blur=` and three new sizes for the image resizer; longer keep-alive; a slow-connection test proxy in `tools/throttle-proxy.js` for testing the apps against this server on a bad line.

## 1.6.73 — 2026-10-08

- **The healer does a great deal more.** It ran 14 checks a minute and its log check only counted errors. It now runs 29, in seven groups, and still finishes in milliseconds:
  - **It reads the log by meaning.** About thirty known problems — disk full, too many open files, a data file that would not save, ffmpeg missing or failing, the download engine not answering, a rejected TMDB key, a provider rate limit, a push token Apple refuses, someone guessing passwords — each get a plain sentence, and a repair or the name of the button to press. A kind of error it has never seen is reported once, with its text, instead of being a number. A film that keeps failing is named.
  - **It looks at the numbers, not only the log.** How long films take to start and how often they stall or fail, by device and by path; viewings that ended abnormally; encoders and refusals; how downloads have gone over the week; a library folder that has gone missing (reported loudly, never read as "the library is empty"); files that vanished or are cut short; backups; memory heading for trouble hours ahead; helper processes with nothing to do; whether a restart or an install is pending; whether alerts are actually being delivered; the clock; data files growing without limit.
  - **It can press the safe Actions itself**: tidy stream leftovers, re-apply the download-engine patch, rescan when a library drive comes back, back up when the newest backup is too old, retry a file that was replaced. Each has a daily limit and a cooldown, and after that it says "tried N times, needs you" with the button. It can never update, install, restart or send a test alert on its own — that is enforced in code and tested. `"healer": { "autoRepair": false }` switches the repairs off.
  - **Optional AI, off by default.** With an AI key and `"healer": { "ai": true }`, a brand-new unknown error gets a two-sentence explanation — at most five a day, with paths, addresses, e-mails and keys stripped before anything is sent. The answer is only shown; it cannot trigger anything.
  - The Healer card in admin groups all of this, problems first, healthy groups folded to one line, with a list of what the healer did by itself.
- A library drive being away no longer erases the list of finished downloads or the skip-intro timestamps of its episodes.
- Rescan in Actions says how many titles it found.

## 1.6.72 — 2026-10-08

- **Aurora TV 5.1.24: the TV reports what the site reports.** A TV never told the server what it was watching, so it was missing from History, from sessions and from the admin's live "who is watching" (elia). It now says so every five seconds with its position, as the site does, and "browsing" when it leaves the player; a socket that reconnects mid-film says it again. It also sends the playback marks the site sends — how long a film took to start and by which path, stalls, errors — and the usage events it lacked (search, audio track, stalls). In the admin page a TV is now named for what it is ("TV · Aurora TV 5.1.24 · Xiaomi MiTV-AFMU0") instead of "Desktop · Other · Other". A side effect worth having: "hold new downloads while someone is watching" now sees people watching on a TV.

## 1.6.71 — 2026-10-08

- **A slow download gets a second source.** When a download is slow because of where it comes from — no torrent details after two minutes, nobody to download from after three, or a finish time far beyond what its size should take — Aurora starts the next-best source of the same resolution beside it. Whichever finishes first is kept; the other is cancelled and its temporary files removed. You still see one card per title, with "trying a second source" while it happens. It is deliberately careful: the second source is given about a minute to prove it really connects before it counts; nothing is raced when the line itself is the limit, when a speed cap is set, when someone is watching, or when the download is nearly done; a race that makes nothing faster is stopped; at most two other sources are tried per download and one race runs at a time. Sources that stalled, failed to connect or lost are remembered for six weeks and ranked lower for that title. The resolution is never changed behind your back. Tried with real torrents: a dead source was noticed at two minutes, and a weak source was overtaken and replaced by a faster one. `"downloadRace": false` in config.json switches it off.
- **Downloads at once** is a setting (admin → Downloads, beside the speed caps): 1 to 6, now 4 by default instead of 2. While someone is watching, no more than two start; the rest wait and carry on afterwards.
- A torrent whose details never arrive no longer logs an uncaught error.

## 1.6.70 — 2026-10-08

Nine things a hands-on pass through the site found.

- **Auto quality now moves between Original and the lower qualities on HEVC films.** It stayed wherever it was put: the original is HEVC and the lower ones H.264, and the player's own automatic choice never crosses from one to the other. Aurora now makes that choice itself on such films.
- **Back after a run of episodes** goes to where you started, not back through every episode's player — each of which started a stream and moved your place.
- Auto stays in the Quality menu after picking Original.
- Mute is remembered into the next episode and the next film, as the volume already was.
- Original is no longer labelled "re-encoded" on a file that plays directly while a lower quality is showing.
- What's new shows its bold leads as bold instead of printing the asterisks.
- Opening an episode's sources no longer scrolls their heading under the navigation bar.
- The loaded part of the timeline is the part around the playhead, not everything up to the furthest thing ever loaded.
- A catalogue address with an id that does not exist says so instead of drawing a page called "Untitled".

## 1.6.69 — 2026-10-08

- **Server → Actions, in the admin page.** The things that used to need a terminal are buttons: update and restart in one press, what version is this, pull, npm install, restart; run the test suite, test streaming on this machine, tool versions, the health checks, the healer, a test alert; back up now, verify the backups, rescan, the daily refresh, age ratings, missing subtitles (with a dry run); the caches; the download-engine patch. It is a fixed list — each entry shows the exact command it runs, and nothing typed in a browser is ever turned into a command. The page also gains the Backups table (with download), the Alerts card and a list of recent runs with their output.
- **Two people watching the same repackaged film** at different places no longer knock each other's stream over: each gets its own producer (up to three per film), where there used to be one that both kept re-aiming.
- **`"torrents": false` in config.json now switches torrents off for real** — no download engine, no torrent streams or downloads, no source lookups — and the site stops offering what would only fail. Library playback is untouched.
- Resuming a title that plays directly starts four seconds before where you stopped, like every other stream.
- A page change interrupted by the next one no longer logs an error.
- **Aurora TV 5.1.23.** Closing a menu in the player puts you back on the button that opened it (it used to land on Rewind, so the next OK jumped back ten seconds). The Settings menu on a film with one audio track opened with nothing selected and could not be used. Up from the outermost buttons now always reaches the timeline.

## 1.6.68 — 2026-10-08

- **A quality ladder.** A library film that is repackaged for the browser is now offered as one stream with several qualities under it — the file as it is, 720p and 480p, only those below the source — and the player moves between them by itself as the connection changes, up as well as down, with no rebuild and no black gap. The Quality menu gains Auto, and a pick is a switch inside the same stream. Every quality is cut at the same places, to the frame (checked on three films), and the lower ones are only encoded when someone is watching them. Data saver starts on 720p and stays at or under it. Direct play and the TV app are unchanged; iPhone's own player and torrents do not use the ladder yet.
- **The end of a film is no longer taken for a slow connection.** Every film switched to a 480p re-encode for its last eight seconds.
- **Back after an episode.** Leaving an episode opened from its show page goes back to that page instead of stacking a second copy, which had made Back bounce into the player again.
- Quality → Original no longer claims a re-encode on a file that is playing directly.
- A hung quality change can no longer hold back the "Playback stopped" card.
- A kids profile following a link to a blocked title's player is told why.

## 1.6.67 — 2026-10-08

- Aurora TV 5.1.22: the logo in the side rail is larger and crisp (elia: it read as low-res). It was a single image the TV shrank on the fly to 52 pixels; it is now drawn about a third larger closed and half again larger open, from files rendered at the exact pixel size each screen uses, 1080p and 4K, so nothing is rescaled.

## 1.6.66 — 2026-10-08

- **Browser tests.** `npm run test:ui` drives the real web app in the installed Chrome against a private, offline server with a generated library: 106 tests across the profile wall, navigation, library, title pages, the player (including stall recovery), settings, live updates, kids profiles, images and the admin page. See `docs/testing.md`. The first run found ten bugs; three are fixed here and the rest are pinned by tests marked todo.
- **"Help improve Aurora" off now stays off.** The switch in Preferences → Privacy was never stored by the server, so it came back on after a reload.
- An episode you own stays playable from its sources panel when the source provider cannot be reached.
- A kids profile that follows a link to a library title it may not see is told so, instead of landing on Home without a word.

## 1.6.65 — 2026-10-08

- **A logo.** Aurora has its own mark now, "Beam": a play triangle cut into bands of green, teal and violet on a dark purple-green ground. It is the site's icon and Home Screen icon, the notification badge, the mark in the navigation, and on the TV the launcher icon, the banner and the mark in the side rail. The sources and the script that redraws every size are in `docs/brand/`.
- **Seeking in transcoded streams lands where the playlist says.** The on-demand transcoder promised one set of segment lengths in its playlist and cut another, so a long film could drift, stutter at a seam or end early. It now cuts one segment per picture group at the places the playlist names, checks the first ones against the promise, and for the rare damaged file that cannot be cut that way it says no once and falls back to the ordinary stream instead of guessing. Measured exact on seven file and format combinations.
- **Kids profiles, tightened.** A title with several ratings is judged by its strictest one. Leaving a kids profile on the TV asks for the household PIN (a number pad; the lock survives closing the app), and the profile wall shows a KIDS badge. In a house with a kids profile and a PIN, a grown-up profile with no password asks for the PIN too, so open mode is no longer a way round. A few small leaks are closed: a poster asked for by its address when the title is not one the profile may see, an unlock token issued to a kids profile being read as a grown-up one, and the offline copies a browser keeps (dropped when a kids profile is entered or left).
- **Subtitles and dubs are remembered by language.** Pick Hebrew, English or Russian subtitles (or switch them off) and the next title starts that way, on the site and on the TV; the automatic subtitle fetch no longer overrules what you chose.
- **Backups.** Once a day the server writes one small archive of everything a household would miss — profiles, progress, lists, follows, sign-ins, settings, usage, its own configuration — keeping seven daily, four weekly and three monthly. It is a plain `.tar.gz` that opens anywhere. By default it sits in `data/backups`, on the same disk as the data: set `"backupDir"` in config.json to another drive or a synced folder for a backup that survives the disk.
- **Health alerts.** The server tells whoever runs it, once and in a sentence, when the disk is filling, ffmpeg is missing, the download engine is dead with jobs waiting, there has been no backup for two days, or it keeps restarting — and again when it recovers. Sent through ntfy or Telegram when configured, and listed at `/api/admin/alerts`. `"healthPingUrl"` pings a dead-man's-switch service every five minutes.
- **Web Push.** Notifications on iPhone did not arrive: the sender's contact address was a placeholder, which Apple refuses. It is now the site's own address (or `"pushContact"` in config.json), and the log names the push service's reason when one says no. A subscription may only point at a real browser push service (Google, Mozilla, Microsoft, Apple), never an arbitrary address.
- **Aurora TV 5.1.21** carries the logo, the kids PIN and the language memory.
- Restarting from the admin page saves everything first.

## 1.6.64 — 2026-10-08

A round built in parallel and then tested in a real browser and on the Mi TV.

- **Kids profiles.** Mark a profile as a kids one with an age limit (all ages, 7+, 12+, 16+) from its edit sheet or the admin's People tab, and it only sees titles rated at or under that age — home, browse, search, the library, title pages, X-Ray, streams and downloads are filtered on the server, and anything without a known rating stays hidden. Leaving a kids profile on the site, or switching kids mode off, takes a household PIN (4–6 digits, set by whoever enables kids mode first, changeable by the admin). Needs a TMDB key for ratings. The TV gets the filtering but has no PIN step yet.
- **The player recovers from a silent stall.** After six seconds of a frozen picture it gives the stream a harmless nudge, after twenty it rebuilds an idle stream at the same second, and if that fails it says so with a Try again card — never touching a seek in flight, a torrent waiting on its swarm, or a watch party. A fatal stream error now rebuilds at the playhead instead of restarting a film at 0:00, and a far seek that "ended" the stream recovers at the place you asked for.
- **Still watching?** After three episodes have started by themselves with nobody touching anything, Up next asks instead of counting down.
- **Next episode is the next episode.** Next and Up next used to jump to the next one *on disk* (E4 → E8 when E5–E7 were not downloaded); they now offer the real next episode and open its sources when it is not here yet.
- **Phones.** Leaving the tab while a film plays moves it into picture in picture where the browser allows; Safari gets an AirPlay button when an Apple TV is in reach and the stream can be handed over; the installed app has Home Screen shortcuts and puts a number on its icon when a download finishes in the background (not on iPhone yet). The lock-screen controls no longer lose their title when an episode changes.
- **HDR.** HDR10 and HLG titles that have to be re-encoded for a device that cannot play them directly are tone-mapped to SDR, so they no longer come out grey. Direct play and every SDR title are untouched — their encodes are byte-for-byte what they were. The server times the filter on its own hardware at startup and only uses it where the stream stays at least 1.5× ahead of real time; `AURORA_TONEMAP=0` switches it off.
- **Aurora TV 5.1.20.** The TV hears the server instead of asking it: a download counts up on its card and turns playable the moment it lands, and Home, Movies and Shows pick up new arrivals by themselves (an idle title page had also been re-asking the server in a loop; that is gone). Aurora's row on the TV's home screen refreshes every few hours with the app closed and tidies its old pictures. Shows can be followed from the TV. The dub and subtitle you pick follow your profile between the TV and the site. Poster slots show a soft preview while the picture loads.
- **Admin log.** The once-a-minute "OperationError: User-Initiated Abort" was pm2's own exception hook printing every dropped web peer beside Aurora's quiet count; the harmless case is now filtered before that hook sees it, and real errors still print.
- **README** rewritten, with pictures. Three logo proposals are in `docs/brand/` (none installed).

## 1.6.63 — 2026-10-08

- Aurora TV 5.1.19: Aurora on the TV's own home screen (elia: "like Disney+ does"). A row named Aurora sits among the other apps' rows: what this profile is part-way through comes first — the frame it stopped on, with its progress — and the recommendations follow. Pressing a resume entry opens Aurora straight into playback at that point; pressing a recommendation opens its page. The row is rewritten whenever Home loads and only when it changed, and it leaves the TV's home screen when the profile is switched. Measured on the Mi TV's Google TV home: the row shows, with pictures; the launcher's own "Continue watching" row is kept for partner apps and did not take Aurora's entry (it is still published, for launchers that do). Pictures that live on the Aurora server are fetched inside the app, with the session, and handed to the launcher through a small read-only provider — the launcher cannot sign in, and refuses a plain-http LAN address.

## 1.6.62 — 2026-10-08

- Aurora TV 5.1.18: an update no longer waits for the app to leave the screen (elia: on new streamers that rarely happens, so a TV stayed on the old version for days). The build is still fetched quietly, and when it is on the TV a sheet says so: **Restart now** or **Later** — never over the player or another sheet. Restart now installs it at once (about three seconds on the Mi TV); Later keeps the old behaviour and installs when Aurora next leaves the screen. Android refuses to let an app reopen itself from the background, so after the install the TV returns to its home screen and the sheet says so honestly — unless the viewer allows "Display over other apps" for Aurora (a third button on the sheet opens that settings screen), in which case Aurora comes back by itself, measured at about ten seconds.

## 1.6.61 — 2026-10-07

- Next episode, on the TV and the site (elia): a button in the player's row beside +10, there from the start of any episode that has one after it — Up next at the credits can be dismissed, and was no help to someone who wants the next one now. A press saves your place and starts the next episode; a watch party's host carries the room along. Library episodes on the TV; on the site a streamed next episode opens its page to pick a source, as Up next does.
- Aurora TV 5.1.17: the nav rail's aurora curtains are gone (elia: "ditch our attempt of the aurora effect and just add the hues"), replaced by the room's hue — and it moves (elia: "make them move a bit"): two soft glows, violet high and green low, drifting and breathing on the native driver. Measured on the Mi TV with the rail open: 60 frames a second, no janky frames; nothing is drawn while the rail is closed, and a slow box gets the same glows standing still.
- Aurora TV 5.1.17: a cover that failed to load is asked for again (elia: "it will just not try again") — twice quickly, then the server's backup poster for the title, then every half minute while the card is on screen.

## 1.6.60 — 2026-10-07

- Web: blur-up placeholders (elia). A poster or hero shows its picture's colours and rough shape from the first frame, and the real picture comes into focus over it, instead of a grey shimmer. The server keeps a 16-pixel WebP of every picture it hands out (about 230 bytes, made in the background with ffmpeg and cached on disk) and sends the ones it has beside a page's data — the hero's slides and the posters first, up to 120 per answer — to browsers that ask for them; the TV app and older tabs get exactly the answers they always got. The first visit after a new title appears has none for it; the next one does. On the lite tier and with reduced motion the picture simply replaces the placeholder.

## 1.6.59 — 2026-10-07

Ten of the streaming practices from the report, on the site (elia picked them):

- **Lock screen and headset controls (Media Session).** What is playing — title, episode, picture — with play/pause, ±10 s and a scrubber on the phone's lock screen, the notification shade, the iPhone's Dynamic Island, a headset's buttons and a keyboard's media keys.
- **Picture in picture.** A button in the player floats the film over other apps and tabs (desktop, Android, and Safari's own on iPhone/iPad).
- **Your languages follow you.** The audio language you pick in the Audio menu and the subtitle track you pick (or "Off") are remembered on the profile and applied to the next title that has them, on every device.
- **Resume four seconds early**, so you come back before the sentence, not in the middle of it.
- **An error card instead of a dead player.** A stream that stopped for good says so, with "Try again" (from this second) and "Back".
- **Pages follow the library.** The Movies and Shows grids and open search results update by themselves when a download lands or a file goes — same filters, same scroll.
- **Follow a show.** A Follow button on a show's page: new episodes download by themselves when they air (checked every three hours; only episodes aired after you followed, never one already here or queued).
- **Notifications with Aurora closed (Web Push).** "Tell me when it's ready" in Settings now reaches this device even when the tab is shut: a download you asked for, or one a follow fetched. No third-party service and no new dependency — the server signs an empty push and the service worker asks it what to say. An iPhone needs Aurora added to the Home Screen first, and the setting says so.
- **A page on its way shows its outline** (a heading bar and a grid of shimmering cards) instead of an empty dark page, when the wait is long enough to notice.
- **Sign out everywhere else**, next to the list of signed-in devices: every other session and unlock of the profile ends; this device stays.

## 1.6.58 — 2026-10-07

- Web: the TV's small touches, on the site (elia). The player's menus (subtitles, timing, speed, audio, quality, playback, subtitle style, help) carry a glyph on every section title and the violet-to-green hue in the glass; the X-Ray sheet carries the same hue; a film being saved shows a mint strip along the foot of its hero button that follows the download.

## 1.6.57 — 2026-10-07

- Trailers in 1080p, on the TV and the site (elia: "right now it's just on low res always, right?" — yes: YouTube sizes its quality to the player's CSS pixels, and setPlaybackQuality has been a no-op for years, so a 1100px TV frame or a 1650px laptop hero got 720p). The player is now laid out at exactly 1920 CSS pixels wide and scaled down to fit, so YouTube serves 1080p — exactly 1920, never more: at 2200 YouTube handed the Mi TV 2160p and the interface fell to 63% janky frames. A line or box that can't carry it steps down by itself: two rebuffers in the first 25 seconds (or one longer than 2.5 s) shrink the player to 1× and reload at the same second, and the session stays at 1× after that; a box the perf tier already judged lite, or a browser on the lite tier or data saver, starts at 1×. The trailer modal on the site gets the same doubling below 1100px wide.
- Aurora TV 5.1.16: a title page's small buttons (My List, Trailer, X-Ray, Versions, Watched) light up as a white disc when focused, like the player's buttons, instead of a ring drawn around disc and label that cut through the word (elia); the film's download strip and hint sit clear of the focused Play's ring (elia).

## 1.6.56 — 2026-10-07

- Aurora TV 5.1.15: a film the library lacks gets the episodes' flow (elia: "remove the warning from the Stream button … pressing Play downloads the best and only a long press opens the sources panel"). The button reads "▶ Play"; a press saves the server's best source (recommended, else best-seeded) and the button carries the job — "⬇ Starting", "⬇ Saving 34%" — with a mint strip and a line under it ("Saving the best source · hold Play for other sources"); a hold opens the list of sources. When the download lands the page turns into the copy's Play by itself. Idle, the line says "Press Play to save the best source · hold for the list".

## 1.6.55 — 2026-10-07

- Aurora TV 5.1.14: the X-Ray sheet carries the same violet-to-green hue as the player's menus (elia).

## 1.6.54 — 2026-10-07

- Aurora TV 5.1.13: the Home billboard's picture is a fixed layer that fades out with the scroll instead of travelling with the page and ending in a line a third of the way down the screen (elia: "under the hero on home it gets cut and it's noticeable").
- Aurora TV 5.1.13: subtitles sit lower while the controls are up — the old height dated from the taller chrome and left the cue floating mid-picture over the slimmer timeline (elia).
- Aurora TV 5.1.13: a card that has slid past a shelf's left edge fades into the page under the rail instead of being cut (elia); the room light has a touch more of the aurora's green, a third bloom low on the right (elia: "add some green hue, just a bit"); the player's menus (subtitles, speed, settings, watch together) carry an icon on every section title and a violet-to-green hue in the glass (elia); a poster that fails to load falls back to the title tile instead of an empty frame (seen in search results on the Mi TV).

## 1.6.53 — 2026-10-07

- Aurora TV 5.1.12: X-Ray on the TV (elia: "why not add X-Ray also to TV?"). An eye button on every title page and in the player's row: who is in this, who made it, what people thought — a sheet that rises from the foot of the screen with a small overshoot, the phone's shape at TV size. For an episode: its own guest cast first ("In this episode"), the regulars under them, the air date, runtime and rating, the director and writers; for a film or a show: cast, ratings, release, runtime, country, the crew by job. Faces are round portraits that keep their initials until the picture lands; Back closes; opened from the player the film pauses and resumes when the sheet goes. The server answers by library id now (`/api/xray?itemId=`), so the remote never needs to know a show's IMDb id or an episode's numbers.
- Aurora TV 5.1.12: an episode that is being saved wears a small download glyph after its "STARTING" / "SAVING 34%" text (elia).

## 1.6.52 — 2026-10-07

- Aurora TV 5.1.11: the collapsed rail's active dot is a lit pill like the hero's dots — taller, white, with the soft glow — instead of a plain white dot.
- Aurora TV 5.1.11 and the site: the episode to watch next carries the same rise in the accent purple; one that is also on disk blends both — green at the foot rising into purple (elia).
- Aurora TV 5.1.11 and the site: an owned episode's green rises from the card's foot and fades toward the top (elia), over the glass — baked as a small gradient image on the TV, two stacked gradients on the site.

## 1.6.51 — 2026-10-07

- Aurora TV 5.1.10 — four fixes from the household (elia), and the look of an owned episode: a soft green glass on the card instead of a tick on the picture, on the TV and the site (elia: "a green hue background"). **The dub:** the player's settings menu lists a multi-dub file's audio tracks (language, codec, channels, "Original") and switching restarts the stream at the same second with that track; the TV and the web both start on the title's original language — TMDB's original language for the title, matched against the file's audio tags on the server (`/api/item` marks the track `original`). **Watched controls:** hold OK on an episode card for Mark watched / unwatched, Sources and Play; a "Mark season watched" pill under the season pills ticks the aired episodes off (or back) with the same writes the site makes, so the web and the TV agree; streamed episodes now show their watched state on the TV too. **Trailers:** open in the TV's own YouTube app when it is installed (hardware decode; the in-app embed stuttered and dropped frames on real sets) — the manifest now declares the package visibility Android 11+ needs, which is why "Open in YouTube" did nothing before; the embed stays as the fallback. **Episodes, the site's flow (elia: "press on it downloads the best source and only a long press opens the source list"):** a press on an episode you don't hold saves the server's best source at once (recommended, else best-seeded) and the card carries the download — "SAVING 34%" in the kicker and a mint bar, polled while it runs; hold OK for Sources, Mark watched and Play. The number is gone from the still (the kicker says "EPISODE N"), and Continue Watching's bar is the site's violet-to-mint ramp with the lit bead. **Updates:** a TV that has not yet allowed Aurora to install apps is no longer held for the quiet update (which cannot run without the permission and failed silently) — the sheet shows at once; the install permission is asked for before the download, the screen reopens through fallbacks when the per-app one is missing, the manual path is spelled out, and coming back from Settings carries on by itself.

## 1.6.50 — 2026-10-07

- Admin, People tab — the design pass (elia: "more icons, easier to use, fonts, sizes"): stroke icons of the side nav's family throughout (modes, devices, downloads, addresses, every action), the sign-in status as chips (mode in one line, Google popup / TV code flow each a chip), quick filters with counts over the table (All · Online · Claimed · Not claimed · Needs attention), the table sorted with who is here now first then most recently seen, a live dot for "now", device and download icons in the cells, a chevron that says a row opens. The sheet: icons on the section titles and the sign-in facts, poster thumbnails on the recent downloads, a live dot on the address a device is connected from, tap any address, username or email to copy it, icons on the actions and Delete set apart under a dashed line, shorter tile labels, the scroll kept across live re-renders, a loading line before the first payload.
- Playback: "Original" is confirmed to be the file's video bit for bit — a copy, never re-encoded — on every device that can decode its codec (direct play for MP4/H.264, an HLS copy for MKV and HEVC). Only a device that cannot decode the codec (HEVC, AV1, 10-bit on most phones and desktops) gets an H.264 re-encode, and that encode now runs at crf 18 / superfast instead of crf 23 / ultrafast (elia: "I don't want low-bitrate artifacts, I want the real image as we downloaded it"); the Quality menu says "re-encoded — this device can't play the file's codec" there instead of claiming the file. The slow-line 720p/480p encodes keep their bitrate ceilings: those are about data, not fidelity.

## 1.6.49 — 2026-10-07

- Web: a hero picture that was served small — on a slow line the billboard and the title pages ask for a 780px picture at 1× density — is replaced by the full-size one later, by itself (elia): when the viewer has been still for a few seconds, the tab is visible, nothing is playing, and the line is neither slow nor on data saver, the full picture is fetched at low priority, decoded off-screen and swapped in — the same picture, sharper, nothing moves. A slide that has turned or a page that was left is skipped; a picture that was already full-size costs nothing. A line that recovers, a tab that returns or a window made wider tries again.

## 1.6.48 — 2026-10-07

- Admin, the People tab redone (elia: "reorganize and redo the whole People tab so it's easier to use and shows what's really relevant"). The sign-in switch sits on top as a segmented control and stays there while you scroll — never folded — with the current mode's one line and the Google setup behind a "how to set it up" fold. Who is waiting for approval shows only while someone is. Everyone is ONE table — person, sign-in (username, Google badge, email), last seen, devices, downloads, status — with five tiles above it (people, claimed, online now, devices connected, banned) and a search box. "Connected now" lists every open app or tab with its device and address, and for a device that hasn't opened a profile, who has used that address before ("probably elia"). Banned addresses fold at the bottom.
- Admin: press a person for their sheet — their sign-in details, last seen / addresses / signed-in devices / started / finished / list, who of theirs is online now (with Kick), their last 5 downloads with status and progress, their last 8 addresses and devices with Ban / Unban, and every action: Suspend / Unsuspend, Kick (sign out of every device), Reset password (they must pick a new one at the next sign-in), Set password, Delete. Full-screen on a phone.
- Server: `GET /api/admin/people` (one payload for the tab), `POST /api/admin/profiles/:id/kick` (closes live sockets, revokes sign-in sessions and unlock tokens), `POST /api/admin/profiles/:id/force-reset` (a new password is required at the next sign-in; `on: false` withdraws it). The gate honours it: the current password still opens the profile, then "Pick a new password" must be saved before going on; a new password — the person's or the admin's — clears the flag. Tests cover the flag and the token revocation.

## 1.6.47 — 2026-10-07

- Web, the sky on a phone (elia: the aurora still showed vertical cuts across the band on a real iPhone, not in a browser's phone mode): the curtains are painted as one-pixel columns at quarter resolution and rely on the upscale's smoothing to blend — iOS Safari ignores the high-quality smoothing hint, so the columns showed. Phones now get no curtains: a fuller starfield (210 stars, a fifth of them bright) that swings further between dim and lit, over a faint, still wash of the same violet and green so the glass keeps its tone. Desktops keep the aurora.
- Web, the sky everywhere (elia: "add more stars and shooting stars"): the desktop field grows from 170 to 260 stars with more bright ones, and every 7–16 seconds a shooting star crosses a tenth of the sky in under a second — a bright head, a tail that fades to nothing, flaring at once and dying away.

## 1.6.46 — 2026-10-07

- Web, the aurora on a phone (elia, iPhone 18 Pro: "the aurora effect looks choppy when scrolling"): three causes, all fixed. The sky canvas was sized to the viewport, which shrinks and grows as Safari's toolbar collapses while you scroll — each change reallocated and cleared the canvas mid-scroll; it now keeps the large viewport's height (100lvh) and ignores a toolbar's worth of height change. A phone painted the aurora at a fixed 12 fps, a slideshow on a 120 Hz screen — the cadence now follows the measured cost of a frame (30 fps when a frame is under 4 ms, 20 when under 9, 12 beyond). And the 150 ms hold after every scroll event, which left the aurora standing still through a fling and jumping after, now applies only when a frame is measured dear, on any device.
- Web: a device tier for the glass look — a genuinely weak device (two cores, 2 GB, or data saver) gets no live blur and flat tints on the chrome (`data-fx="lite"`); everything else keeps its glass.
- Web: a source row's audio flags no longer run out of the card and push the whole page sideways on a phone — at most five flags then "+N", and the line clips.

## 1.6.45 — 2026-10-07

- Web, scrolling (elia: "the background animation stops and it looks bad", "scrolling is laggy and choppy, especially to or from the hero"): the aurora sky no longer pauses while a desktop scrolls — the hold stays on phones only — and the surfaces that made every sky frame expensive stopped blurring what is behind them: the hero slab (its art fills it edge to edge, so the blur was never visible) and the many small glass cards (episodes, source rows, taste tiles, party strip). They keep the tint and the edge light.
- Web, choosing a stream for an episode (elia): the list shows the top three sources with one "Show all N" for the rest; pressing Save puts the list away and the episode card carries the job — "Requested" / "Starting" / "Downloading 34%" in the kicker and a mint progress bar, live — no "Downloading now!" modal. Pressing a downloading episode says how far it is; a HOLD (or right-click) on any episode brings its sources back. The block is away until an episode asks for it.
- Web: episode cards a touch less see-through (each stop of the glass fill lifted by 0.03), with hover and focus stepping up from there.

## 1.6.44 — 2026-10-07

- Aurora TV 5.1.8 — the episode timeline lies on the still's own bottom edge and the still's bottom corners are square under it (its top corners stay round), so the bar's ends no longer poke out past the picture's rounded corners (elia's photo).

## 1.6.43 — 2026-10-07

- Aurora TV 5.1.7 — the episode card's glass half is written like the site's (elia: "add a bit more info … make sure all episodes have all of the data"): the kicker "EPISODE 3 · 49 MIN" — the file's length for an episode on disk, the show's typical runtime from the catalogue for the rest, since Cinemeta has none per episode — the name, two lines of synopsis, and a foot line that leads with the air date (▶ 4 Feb 2022, the year dropped when it is this year) with CC and a ✓ once watched. A part-watched episode's progress is the site's timeline — a 3dp track on the seam between the still and the glass, the violet fill with its glow and a lit white bead at the head — instead of a slab inside the picture. The date comes from Cinemeta for every episode, so cards 3 and 4 no longer sit empty under their stills — before, only an episode on disk had a runtime to show. The site's three air states are ported: a dated future episode is greyed as upcoming, a date-less one past the season's last dated episode reads "Date TBA", and a season with no dates at all is simply aired.

## 1.6.42 — 2026-10-07

- Aurora TV 5.1.6 — episode cards take the site's glass look (elia: "the very small border and the glass background on the bottom half"): each card is a translucent box (white at 6%, 9% while focused) with the 1dp light edge every card has, the still inset 5dp inside it with the smaller corner radius, and the name, runtime and CC / WATCHED tags on the glass under it. A focused episode card — and a film's "More like this" card — scrolls the title page to its end, so the row never sits flush on the screen's edge (seen on the Mi TV: the box's foot at 1075 of 1080px).

## 1.6.41 — 2026-10-07

- Aurora TV 5.1.5 — the title pages take the Max / HBO shape (elia's references): the picture is the title's real key art (metahub's background, not a random frame still), it lives in the **upper right** — from 30% of the width to the edge, 76% of the height — and melts into the page down its left side and at its foot; the words sit on the plain page to its left, never over it — title, one small facts line, ONE big Play / Resume / Continue button, a row of small round icon buttons with tiny labels (My List · Trailer · Versions · Start over · Watched, or Similar on a show), and only then the synopsis, genres and cast. The page scrolls: a show's season pills and episode rail, and a film's "More like this" shelf, sit below the fold and come up as focus moves down.

## 1.6.40 — 2026-10-06

- Aurora TV 5.1.4 — the title pages redrawn as a designer would (elia): the artwork is the page, the lockup sits low on the left over a wider, darker ramp (title, one facts line with the badges, a quiet genre line, a two-line synopsis, the cast), **one row of equal buttons** (Resume · Start over · Other versions · Trailer · My List · Watched), and the half of the screen that was empty carries a **"More like this" shelf** of real cards at the foot, like a show's episode rail. The poster and the genre chips are gone from the film page.
- Home: no warning sign on the billboard's Stream (it stays on the title page and the source rows); the billboard's picture dissolves lower, under the first shelf's heading; a touch less air between the lockup and Continue Watching; content sits closer to the collapsed rail.
- The collapsed rail's dark edge reached the bottom of the screen 27dp short — its scrim was sized against the strip's padding box. Fixed.
- A dark-purple glow spreads from the centre of the background (~40% at its heart), baked into the one ambient image with the aurora green.

## 1.6.39 — 2026-10-06

- Aurora TV 5.1.3: the player's timeline is the site's (elia). The two times sit either side of the bar on one row, the track is 6dp (8 with focus), the fill is the violet → cyan → mint ramp with a mint glow, and a lit white bead marks the head and grows a little while the bar has focus. The intro and credits ticks stay.

## 1.6.38 — 2026-10-06

- Aurora TV 5.1.2 — the TV's scale, measured against tvOS and the Google TV app (elia: "elements too big, claustrophobic", 2026-10-06). The type scale steps down (hero 30, title 24, row 18, body 15, small 13), buttons are 40dp tall instead of 50 (tvOS's are 33 at our canvas, Google TV's 40–48), the billboard is 66% of the height like the Apple TV app's top shelf and its lockup is wider with a brighter two-line synopsis — the poster card beside Details is gone, the backdrop is the picture. A film's page follows: smaller poster, tighter facts and chips, 40dp buttons. Stream buttons carry a ⚠ (billboard, title page, source rows) — a stream is a slow start you may not want. The background has a breath of the site's aurora green, baked into the one ambient image so it costs the box nothing.

## 1.6.37 — 2026-10-06

- Aurora TV 5.1.1: **4K and 16:10 panels look like a 1080p set.** Android TV panels report different dp sizes (the Streamer and most 1080p sets 960×540, many sets 1280×720, 4K sets 1920×1080) and the app drew fixed dp, so on a big panel the whole interface was tiny and sat low. The app now lays out on a 960-wide logical canvas and scales it to fill the screen — twice the size on a 1920-wide panel, 1.33× on 1280; a 16:10 panel gets a taller canvas and the layout flows into it. The video view switches to a TextureView on a scaled canvas (a SurfaceView ignores the scale). Nothing changes on a 960-wide panel. The sandbox's 1920×1080 frame shows it.

## 1.6.36 — 2026-10-06

- Aurora TV 5.1.0 — the TV catches up with the site's look (elia's ten points after the Mi TV pass):
  - Cards carry the site's one-pixel light edge.
  - **AI** takes New's place in the side rail: describe the mood, pick Movies or Shows, an era and a length, and the recommender answers with cards and a line on why each one fits. New lives under Settings → What's new (with its dot).
  - A film's page has the poster at the lockup's left, genre chips, Play / Other versions / Trailer / My List in one row and Start over / More like this / Mark watched as smaller pills under it; "Stream now" is "Stream". No STREAM tags on episode or landscape cards.
  - Sources read like the site's list: the quality, what the copy is in plain words (BluRay · DD+ · H.265), seeders and size — no release names. **Pressing a row saves it**; Stream is the smaller button beside Save, so a stream is one press further away than before, and your own copy is a green "Yours · In your library · Plays instantly" row with Play.
  - A slimmer player: smaller buttons, a tighter top and bottom band, the title at the row size — more picture. Ticks on the bar where the intro starts and ends and where the credits begin, like the site. The popups are narrower and tighter and sit just above the bar; Autoplay only shows for an episode.
  - Continue Watching cards are the site's: 16:10, the frame you stopped on (a library title) or the landscape art, the title set large on a deep fade, the episode and "▶ N min left" under it.
  - The billboard's dots are the site's lit pill. **RIGHT on the last hero button turns the billboard a slide, LEFT on the first turns it back; UP from the hero opens the side rail.**
  - Tidy-ups: the episode player and Continue Watching say the episode's real name, not "Episode 1"; Settings shows one chip for Sci-Fi however the sources spell it.

## 1.6.35 — 2026-10-06

- Aurora TV 5.0.3, from a full pass on a Xiaomi TV (Android 14, 2 GB): the nav rail's Search is reachable again — UP from Home jumped to the profile pill because two focus claims raced as the panel opened, so Search could only be reached by wrapping the other way; pressing a lit rail item now still goes there (Movies from a film's page, Preferences from My downloads — it used to just close the rail); the Sources screen is opaque, so the title page no longer ghosts between the rows; the subtitles menu opens scrolled to the ticked track instead of on a list that looked unmarked; and the first launch after the TV wakes gives the house server a second ping before falling over to the remote one, which on a closed server meant the QR sign-in instead of the profile picker.
- The APK on the server is 5.0.3 (build 58).

## 1.6.34 — 2026-10-06

- Settings → Your profile is tidy: your avatar and name with "Password protected" under it on one line, then rows like every other setting — Edit profile & password, Upload a photo (Change / Remove photo once you have one), Your Aurora Wrapped, Pick titles you love — each with an icon, one short line and a chevron. It was a stack of mismatched pills.

## 1.6.33 — 2026-10-06

- The phone's tab bar has AI first and Search last — the two swapped places.
- Haptics that actually arrive on an iPhone. The tap a web page can trigger there only works in the moment after a finger lifts, so a hold-to-peek now taps as the finger comes off the card (Android taps the moment the hold lands). A tap also goes with adding to or leaving My List, marking something watched, pressing Save on a source, flipping a switch in Settings, and the X-Ray sheet settling on a stop.

## 1.6.32 — 2026-10-06

- A downloaded episode in 1080p or better just plays when you press it — there is nothing to choose. An episode that is not on disk, or a smaller copy, still opens its sources (with your copy first when you have one).
- The "In your library" row no longer looks like two buttons pressed together — an old style was still applied to it.
- The Save button's states read properly again while a download runs: Waiting · Queued (dots) · Starting (dots) · 47% with a progress line · Saving · Saved ✓ · Retry. The progress line had been hidden by an older rule.
- Home's billboard has the same one-pixel light edge as the cards.

## 1.6.31 — 2026-10-06

- The list of sources is redrawn, the way a versions list looks in Infuse or Plex: one calm row per source — the quality on the left, what the copy is in plain words (BluRay · H.265 · DD+), under it its size and how well it is seeded, and on the right Stream and Save. The paragraph of advice, the "Save it, then watch it" panel, the per-row "vs ★ BEST" sentences and the file names across the page are gone (a row's tooltip still carries the file name and the advice). The first eight show (five on a phone), with Show all for the rest, instead of a box that scrolled inside the page. Your own copy, when you have one, is one green row at the top with Play. Headings read "Sources" and "Sources · S1 E2".
- On a phone the cast line sits straight under the synopsis on a title's page, before the genres and your rating.

## 1.6.30 — 2026-10-06

- A hold you can feel. Holding a card to peek at it now gives a small tap under the finger the moment it opens — a vibration on Android, and on iPhones the click Safari makes for a switch (the system offers a web page nothing else). The X-Ray sheet ticks the same way when it settles on a stop.
- The X-Ray sheet on a phone moves with the finger and has three places to rest: the very top of the screen (the whole list, scrollable), the middle (where it opens), and three-quarters down (a strip, with the title readable above it). Let go and it carries on the way it was thrown and settles on the nearest one, easing out; thrown past the last, it leaves. Its list scrolls only when the sheet is all the way up — lower down, dragging anywhere moves the sheet.
- X-Ray leads with the filmmakers: the director, writers, cinematographer, editor and composer as people above the cast (one card each, jobs joined — "Director · Writer"), and for an episode its own director and writers first. They were lines in a table at the bottom. Portraits appear where the source has them.
- Home's billboard on a phone has its round corners and its margin back — the slab it was — at the shorter height.

## 1.6.29 — 2026-10-06

- "✓ 7 ready" is a round download button with a count badge now: the number is how many things you asked for have been downloaded and not opened yet. On a phone it stays where it is. On a computer it shows for ten seconds — when Aurora opens and whenever something new lands — then goes clear, and comes back when the pointer is over it.

## 1.6.28 — 2026-10-06

- The green "✓ 7 ready" pill at the top is an announcement now, not a fixture: it shows for ten seconds when Aurora opens and again whenever something new becomes ready, then fades away. What is ready is still on Home's Tonight row and the Downloads page. (The "⬇ 2 · 47%" pill for a download in progress stays while it runs.)

## 1.6.27 — 2026-10-06

- X-Ray on a phone is a sheet. It rises over the title's page — the way it does over a film in the player — with a grab bar and a round ✕ in place of "Back to the title". Drag it down to put it away (from the bar at any time, or from the list when it is at its top; a quick flick is enough), or press the ✕, tap the page behind it, or go Back. The page underneath is no longer rearranged, so there is nothing to find your way back from.

## 1.6.26 — 2026-10-06

- On a phone the top of the screen is no longer treated as a bar. The three small buttons up there (the logo, the gear, your profile) used to live in one invisible strip fixed across the top edge, and newer iPhones read a strip like that as the page's top bar — a flat band under the clock and a frosted band under that, with the picture starting below both. The strip is gone: the logo floats by itself at the left, the other two at the right, and nothing wide is pinned to the top, so a title's cover and Home's billboard are free to run to the top of the screen.
- Play has a rounder, friendlier triangle, and Trailer has its own icon — a clapperboard — instead of a second play triangle.

## 1.6.25 — 2026-10-06

- Continue Watching looks the same on a computer as on a phone: the taller card with a landscape picture, the title set large at the lower left on a deep fade, the show's name leading for an episode, and "▶ 98 min left" under it.

## 1.6.24 — 2026-10-06

- The nav's words follow what is behind them. Each button — every tab, the logo, the gear, your profile — reads the brightness of what it is floating over and fades between white and dark text on its own: white over a night scene, dark over a pale poster or a bright frame. The glass no longer darkens itself to protect white text; it stays glass.
- X-Ray on a show's page is about the show: the series cast, its ratings, who made it. It used to open on one episode, which read as "X-Ray is about episode 1". An episode is one step away — "The whole series" is the first entry in the picker, and the arrows walk from it into the episodes. (In the player X-Ray is still about the episode that is playing.)
- State changes dissolve instead of cutting: X-Ray taking over a title and giving it back, stepping between episodes inside it, a show's season switching, "Other versions" unfolding, More / Less on a synopsis.
- The STREAM tag is gone from cards — it sat on nearly every poster and said little.
- Every card has a hairline edge (one pixel of light grey at about a third strength), so a dark poster no longer melts into the page.
- Continue Watching on a phone: a taller card with a landscape picture — the frame you stopped on, or the title's own backdrop — instead of a poster cropped to a strip; the title set larger on a deeper fade, the show's name leading for an episode, and "▶ 29 min left" under it.
- On a phone: posters are a touch larger (114px), and both the Home billboard and a title's cover are taller than yesterday's cut.
- "Save next 3" under the offline icon on a show now reads "Save 3 offline" — it saves the next three episodes you haven't finished to this device.
- Aurora added to a phone's Home Screen takes the whole screen: the page runs under the status bar and around the Dynamic Island instead of stopping at a black band beneath it, with its own icon. The top buttons keep clear of the island and the tab bar of the home indicator.

## 1.6.23 — 2026-10-06

- The phone, a size smaller. Posters on a phone were two-and-a-bit to a row and every shelf took 340px of the page; now there are three and a peek, and the shelves sit closer together — about a third more of Aurora on each screen. Corner tags shrink with them (the film / series tag keeps its icon and drops its word).
- Home's billboard on a phone is a little over half the screen instead of nearly all of it, and runs edge to edge and to the very top.
- Continue Watching cards say what is left — "▶ 29 min left" under the title — for films as well as episodes.
- Episodes on a phone are a rail of picture cards you slide through: the still, "Episode 5", the title, three lines of what happens, and the date and length at the foot beside the download and watched buttons. The rail opens on the episode you are up to.
- A title's cover on a phone is shorter, and it drifts: as you scroll, the picture moves at under half the page's speed and the title fades over it; pulling down past the top swells it slightly.
- The tab bar rides lower, over the home-indicator strip rather than a full inset above it, and the top buttons keep clear of the Dynamic Island when Aurora runs full screen.
- Computers, tablets and the TV are unchanged.

## 1.6.22 — 2026-10-06

- Finished streams no longer sit on the disk for good. The server keeps the last few streams it prepared so that re-opening a title is instant — but "the last few" had no clock on it, and three films streamed once in August were still holding 1.6 GB in October. A prepared stream nobody has touched for a day is now removed (the healer does it every round, and says so in its log).
- A lighter start. Every page load fetched the whole changelog (56 KB) just to learn the version number for the dot on the nav; it now asks for the version alone.

## 1.6.21 — 2026-10-05

- Saved copies do what the rest of Aurora does. A title saved to a phone used to be the picture, the sound and the subtitles and nothing more, because everything else is asked of the server while the film plays. Those answers now travel with the copy:
  - Skip intro and Skip recap, and Up next arriving at the credits instead of at a guess — the detected ranges for that episode, and the household's hand-marked intro if there is one.
  - Up next goes to the next episode you have saved, and plays it from the device. With nothing else saved it asks the server, as before.
  - X-Ray in the player: the cast, crew and ratings for that film or that one episode (portraits need the server; without it the initials show).
  - Resume: where you stopped while out of reach is remembered across closing and reopening the app, not only until the app is closed. It used to start from wherever the server last heard of.
- Copies saved before today pick all of this up by themselves the next time the app is open with the server in reach — nothing to save again.

## 1.6.20 — 2026-10-05

- A quality change you barely see. Changing between the original, 720p and 480p used to put a spinner over the film, then four seconds of black, then the picture again. Now the film keeps playing while the new stream is prepared a few seconds ahead of where you are, and takes over when you get there: the last frame holds for about half a second and the film carries on — nothing replayed, nothing skipped, no spinner. A film that is paused or already stuck changes on the spot.
- Faster to notice a struggling connection. Once a second Aurora looks at how much of the film is in hand and how fast more is arriving; when the line is falling behind it steps down to 720p or 480p before the picture freezes (it used to wait for two freezes, or one of eight seconds, and then run a separate speed test). A freeze the watcher did not see coming now counts after three seconds instead of eight.
- And back up again. When a film that was stepped down has had room to spare for a quarter of a minute, it goes back up by itself — at most twice a film, and not again once going up was followed by trouble. Data saver never steps up.
- The message is a small chip in the top corner — "Auto 720p" with Revert on it for six seconds, or just "720p" for two when you chose it yourself — in place of the pill in the middle of the picture and the box at the bottom.
- Fixed: a lighter stream could fail to play at all. Where a file has no sound for the first seconds after the point you were at (a damaged stretch, a track that starts late), the stream came out without an audio track at first and the player went round in circles trying to restart it. The sound now starts with the picture, as silence if need be.
- The New page: X-Ray, quality that follows your connection, Ready to watch, Save the next three and Popular in this house have cards; the two looks, the keyboard shortcuts and resume-with-the-frame are retired from it (the features themselves are unchanged). Everything from this month carries the New ribbon, not only the very latest release.

## 1.6.19 — 2026-10-05

- A title's page on a phone, opened up. Under the cover there is now one plain line of facts (rating, year, length, director) instead of a stack of capsules; Play across the full width; and the rest of the buttons — Trailer, My List, X-Ray, Save offline, Download, Mark watched — as one strip of round buttons you slide sideways, where there used to be two rows of boxed tiles. Your rating and its stars share a line, what is on the server is two quiet lines without a box, and on a series the episodes start sooner. For a film you already have, the other versions are folded behind one row ("Other versions — stream or save a different copy"), so More like this comes right after the film instead of after a list of fifty sources.
- X-Ray on a phone is its own screen: the page folds down to the cover and X-Ray starts right under it (it used to open a screen and a half down, under the synopsis and the rating). The cast is a row of portraits you slide through, with full names, instead of two columns of names cut short; the X-Ray bar with Back to the title stays in reach while you scroll; the episode picker gets a full-width row.
- Back to the title works. It used to bring the rest of the page back but leave the X-Ray panel sitting in the middle of it — on every screen size. Closing X-Ray now removes it and returns you to where you were on the page.
- The sky behind the app on a phone: stars are sharp points again (they were being drawn at a quarter of the screen's resolution and came out as soft blobs, with a faint grid in the glow), there are fewer of them, and the aurora is three calmer bands that run off both edges of the screen instead of five thick stripes and the occasional glowing lozenge.
- Settings on a phone: a setting with a wide button (Subtitle language → "First available") no longer squeezes its explanation into a column three words wide — the button drops to the next line. Genres you like shows one Sci-Fi instead of "Sci-Fi", "Science Fiction" and "Science-Fiction" (pressing it covers all three).
- X-Ray shows a release date as a date ("16 Jul 2010") rather than 2010-07-16, and a date with no time is that calendar day in every time zone.

## 1.6.18 — 2026-10-05

- Trailers on Home start sooner. The trailer used to begin loading only after a title had sat on the billboard for six seconds — YouTube's script, then its player, then the first buffer — so the picture really moved eight or nine seconds in. Now all of that happens while the title sits there: the player is built unseen a second in, and the moment the wait ends the trailer is already playing. The wait itself is four seconds instead of six. Nothing changes on a slow connection, where trailers stay off.

## 1.6.17 — 2026-10-05

- The player's settings menu no longer has a Skip intro section (ignore the detected intro, mark the start and end by hand, clear the marks). Detection and the public timestamp databases do that job; the Skip intro button itself is unchanged. A wrong mark can still be removed in Admin → Inbox → Skip-intro marks.

## 1.6.16 — 2026-10-05

- TV app (5.0.2 source — in the next APK): quiet updates. On a TV running Android 12 or newer, a new build is fetched in the background while you browse and installed the moment you leave the app (Home button, another app, the TV going to sleep) — no prompt; the next time Aurora opens it is the new version. The update prompt is held back for at most a day and returns at once if the quiet install is refused or fails. Older TVs (Android 11 and below) keep the prompt that comes back every half hour. The update that brings this in still asks once, the old way.

## 1.6.15 — 2026-10-05

- Back (Escape, or a remote's Back button) closes X-Ray first — in the player it used to close the sheet and leave the film as well; on a title page it left the page with X-Ray still open behind it.
- X-Ray with nothing to show for an episode no longer draws an empty box, and its saved answers on the server are kept to a few megabytes.
- The "Resumed at…" pill and the lighter-stream pill no longer sit on top of each other when a film both resumes and starts lighter.

## 1.6.14 — 2026-10-05

- A slimmer player dock: the elapsed and remaining times sit on the timeline's own row instead of a row beneath it, the "% loaded" text is gone (the lighter bar on the timeline already shows it), and the padding and the play button came in a little. On a computer the dock is about a third shorter. Same on the TV (source — in the next APK): 32dp shorter, with Skip intro, the resume card and subtitles following it down.

## 1.6.13 — 2026-10-05

- Ready to watch: when something you saved finishes downloading, Aurora says so once wherever you are in the app, with Play on the message (it used to be said only on the Downloads page or the title's own page). Behind a film it is one quiet line. Settings → More settings → Downloads → "Tell me when it's ready" adds a system notification for when Aurora is in the background. Smart downloads stay silent.
- Play-ready copies, only where they are needed: when a download lands whose video is not plain H.264, and this household's devices have actually needed the slow live-encode path this month, the server makes a 1080p copy ahead of time and the player uses it instead of encoding when Play is pressed — it starts at once and seeks freely. Nothing is made for files every device plays as they are, nor when no device here has needed it; copies live in the same capped temporary folder as phone copies, for six days. `"preconvert": false` in config.json turns it off.
- Admin → Downloads → On disk → Running low?: type how many GB to free and Aurora suggests what to delete — only things someone finished and nobody is part-way through, the longest-ago watched first, just enough to reach the number — and shows the list before anything is removed.
- Search, when the box is empty, shows Popular in this house under your recent searches: what the household has been watching in the last six weeks, minus what you have already finished.
- A series you own has a Save next 3 button: the next three episodes you haven't finished are saved to the device one after another, at a size asked once.
- Resuming is quieter: a small pill at the top — "Resumed at 12:34 · Start over" — for four seconds, instead of a card with a picture over the film. On the TV the card is smaller, dimmer and gone in four seconds.
- Good connections are protected: a single slow speed reading no longer switches a device to the light mode — it takes a second reading a few seconds later to agree.
- TV app 5.0.2 (source only — the APK has to be rebuilt): trailers on Home are two per visit instead of an endless loop; a box that is struggling (Android 9 or older, or slow frames measured after Home settles) goes without trailers and with a still aurora, and Settings says so; resolution badges are right for widescreen films; the app reports itself as "tv" in the usage stats.

## 1.6.12 — 2026-10-05

- X-Ray. A new button on every title page (the scan-frame icon) swaps everything under the hero for who is in it, who made it and what people thought: the cast with their characters and portraits, ratings side by side (IMDb, TVMaze or TMDB, and this household's own stars), director, writers, awards, network or studio, release, runtime. Press it again, or Back to the title, and the page is as it was.
- X-Ray knows which episode. For a series the panel is about one episode at a time — its own guest cast, director and writers, rating, air date and still — and opens on the episode you are up to; arrows and a list step through the rest. An anthology (Black Mirror, Modern Love: no cast of its own, a different film every episode) is recognised and leads with "In this episode" instead of a series cast that would be wrong; a regular series shows the episode's guest stars first and the regulars under them.
- X-Ray in the player: the new button pauses the film and raises a sheet with the same panel, on the episode that is playing; closing it picks the film back up. In a watch party the film keeps running for everyone.
- Light on the line and the server: nothing is fetched until X-Ray is opened (a hover warms it on a good connection), answers are kept on the server for two weeks (an episode for a month) and on the device for ten minutes, the next episode is looked up behind the one you opened so stepping is instant, portraits come through the image cache at the size they are drawn, and a slow connection loads six faces at first instead of twelve. Tapping a cast member on a title page searches for them. No key is needed: series come from TVMaze, films from TMDB when the server has a key and Wikidata when it does not.

## 1.6.11 — 2026-10-04

- Settings anyone can read. The page is called Settings now; the first screen is the handful people actually change — your profile, the look, Watching, Subtitles, the genres you like — and everything else (Home rows, downloads, internet, saving for later, privacy, sign-in, what's new) is one press away under More settings. Every section and every setting leads with a plain grey icon, an On / Off setting is a switch instead of a button that says "On", and each one is explained in a single short sentence. Nothing was removed.
- Glass that reads what is behind it. The player's controls, the party panel and the top bar measure the picture under them — the video frame, the hero backdrop — and put a darker layer under their glass over a bright scene, none over a dark one, gliding between the two. Text keeps its contrast without the glass turning into a solid box.
- The Watch together panel is readable: light text instead of grey, slightly larger, and it never drops below a firm dark floor whatever is playing behind it.
- The TV app is announced from the APK itself. The server reads the version out of the published file and tells the TVs that — a notes file that says 5.0.2 beside an APK that is still 5.0.1 used to send every TV into an update that reinstalls what it has and asks again half an hour later. Admin → Server → TV app shows what is on the server (version, build, size, date, fingerprint), what the notes were written for and what the source says, and spells out any disagreement; the healer checks the same. A new build replaces the one file in place — there is only ever one APK on the server.
- Fixes found reviewing 1.6.9–1.6.10 before they reached anyone: a 720p / 480p stream's segments would have been refused by the server (a name check did not know the new stream names); a 720p stream was being picked for lines too thin to carry it (480p now, until there is room); a film's own download was counted as a speed measurement, which could call a good line slow; Data saver was ignored on a fast line; a start that never got going was not treated as a stall; the wait for a lighter stream showed a blank screen; Original on a file the device plays directly now goes back to plain direct play; a phone copy bigger than the cache cap could be cleared while it was still being fetched.

## 1.6.10 — 2026-10-04

- A line that stops keeping up mid-film is handled for you: after two real stalls in three minutes (or one of eight seconds) Aurora measures the connection again, and if the line is the problem the stream steps down by itself — the file → 720p → 480p — at the same spot. A small pill at the top says "720p for your connection" with Revert on it, for whoever would rather wait for the full picture; reverting, or choosing a quality by hand, ends the automatic changes for that film. A stall on a fast line changes nothing (a smaller picture would not fix it).
- Quality is not given up for nothing: a connection that carries the file comfortably is never capped, whatever it was classed as.
- The server looks after itself while doing this. A lighter stream never takes the last encode slot (that one stays free for a device that cannot play its file any other way). Copies prepared for phones are temporary now — removed half a day after they were last fetched, capped at 8 GB in all (`"offlineCacheGb"` in config.json), and not made at all when the disk would be left with under 5 GB; before, every prepared copy stayed on the server forever, and an Original copy is the whole film again.
- The healer watches more: temporary files (how much, which folders; expired phone copies are cleared every round, and finished streams nobody is watching when the disk is tight), encode slots (both busy for ten minutes means people are being refused), the server's own data files (one that no longer parses is a failure; one that has grown huge is a warning), and where the disk is heading — "full in about 30 h at this rate" while there is still time to delete something calmly.

## 1.6.9 — 2026-10-04

- Slow connections are noticed and Aurora goes lighter for them. Each device times a small download from the server shortly after opening and every few minutes (and reads the browser's Data Saver and 2G signals); a slow line gets pictures at the size they are drawn instead of the screen's 2–3× density, a smaller hero backdrop, nothing loaded ahead of time and no hero trailers. One quiet message says so the first time. A fast line is unaffected.
- A lighter stream for a slow line: a title in the library starts as a 720p stream (480p on a very thin line) when the connection can't carry the file itself, and says so. The player's ⚙ menu has a Quality section — Original, 720p, 480p — to change it mid-film at the same spot. If the server can't make the lighter stream, the title plays the way it always did. Library titles only; streamed sources are unchanged.
- Home paints at once when you come back to it, and refreshes its rows underneath, instead of showing the loading skeleton again. On a slow line the last Home is also kept on the device, so opening the app shows the shelves straight away.
- Preferences → Data use: Automatic, Data saver (always light — for mobile data) or Full quality (never adapts), with what the connection looks like right now.
- Admin → Insights shows how many sessions were on a slow, fine or fast connection, the typical measured speed and the slowest tenth, and which devices the slow ones were. A problem report carries the reporter's connection.
- Smart downloads keep to themselves: no message over a film when the next episode starts downloading (elsewhere, one small dim line for two seconds), no "ready to play" when it lands, and they no longer show in the download pill at the top. They are still on the Downloads page, marked AUTO, where they can be cancelled.
- Admin: two libraries on the same disk are one storage bar; the "nothing waiting" note no longer claims there is enough disk space when there isn't.

## 1.6.8 — 2026-10-04

- Admin, rebuilt around six places instead of nine tabs: Home, Inbox, Downloads, People, Insights (Analytics + History) and Server (Status + Logs). A sidebar on a computer, a strip on a tablet, a dock under the thumb on a phone. Every page says what it is for at the top. Old links (#live, #logs, #history…) still land.
- Admin → Home opens with what needs you, as sentences: people waiting to be let in, downloads waiting for approval, open problem reports, title requests, an update to pull, a failing health check — each one a tap away from where you deal with it, and a green "Nothing needs you" when there is nothing. Live (who is connected, kick, ban, the broadcast message) moved onto Home; the ten equal number boxes became four plus one quiet line.
- Admin on a phone: tables are stacks of small cards with every value labelled, instead of seven columns to scroll sideways. Scrolling no longer refetches the page every time the address bar slides away.
- Admin asks before destructive things in its own sheet — the button says what it does ("Yes, delete", in red) instead of the browser's OK / Cancel box.
- Admin, smaller: banned addresses live under People with the devices they came from; Storage sits at the top of Downloads; Rescan library and Clear caches moved to Server → Maintenance with a line saying what each does; a refresh button and a live-updates light on every page; the old play counter and the connection log fold away under History.
- Skip intro is measured the moment a download lands: the audio pass runs for the new episode's season right away (never-analysed episodes first) instead of waiting for the nightly round, and an answer from the public databases no longer stops the file itself from being measured.
- Credits start later, where they really start: the detector's start was landing 10–20 seconds early on the music that leads into the credits. It is now tightened to where the episodes agree densely, then snapped forward to the cut to black when there is one nearby. Every episode is re-measured once.
- Offline copies ask what size you want — Original, 1080p, 720p or 480p, each with its size — and Original is ready in seconds when your device can play the file's video (it is repackaged, not re-encoded; the old way was always a full 720p conversion). The app checks there is room first, says so when there isn't, and a laptop that starts with no connection opens straight on Saved.
- Missing covers: a title whose poster source has nothing now tries a chain of others by IMDb id (Cinemeta, TVMaze, TMDB, iTunes) and keeps the first that answers.

## 1.6.7 — 2026-09-28

- Skip intro, Skip recap and the credits-timed Up next stay current. Every day the server asks SkipDB and TheIntroDB again about every episode in the library, and about every streamed episode someone played in the last month — episodes with no timestamps yet go first, so a new show or last night's episode picks up its Skip intro as soon as someone submits it, instead of waiting a week (empty answers) or never (answers already on file). New downloads and new shows are still asked the moment they land. A streamed episode whose answer is over a day old plays with that answer at once while a fresh one is fetched behind it. A re-ask that can't reach the databases, or that only one of them answered, never erases what was already known.
- Library details stay current too: a show still on the air has its rating, synopsis, genres and poster re-checked daily, everything else monthly. A refresh only ever improves an entry — an answer for a different title or a failed request leaves it as it was, and new art replaces the old only once it has downloaded.
- Admin → Analytics → Skip intro shows when the databases were last refreshed and how much changed.

## 1.6.6 — 2026-09-23

- More like this, rebuilt around the feel of a title. The row used to be TMDB's own "recommended" list, which leans on whatever is popular (Interstellar got Avengers: Endgame and Guardians of the Galaxy). Now Aurora gathers a wider neighbourhood — recommendations, similar titles, and films sharing the source's themes — and ranks it on shared themes weighted by how telling they are ("wormhole" says more than "space"), tone (a comedy or an action spectacle under a quiet drama loses; so does grounded politics under a sci-fi dystopia), the genre, the quality with small-sample ratings discounted, the era and the language. Cartoons never land under live action, documentaries never under fiction, kids' TV only under kids' TV; the title's own franchise stays on its own shelf and any other franchise gets one spot. Hover a card to see why it is there ("Same vibe: alien contact · scientist"). On a hand-judged set of twelve titles, good picks in the top ten went from 29 to 54 and bad ones from 12 to 7. Rows rebuild on their own the next time a title is opened.
- Smart downloads tidy up after you: an episode that smart downloads fetched for you is removed from the server once you have finished it and started a later episode of the same show — with its subtitles, and its folder if that leaves it empty. Never anything downloaded by hand (or shared with a hand download), never someone else's smart download, and never an episode another profile is part-way through. A finale stays until you remove it. Preferences → Playback → Tidy up watched episodes turns it off for your profile.
- Subtitles move up while the player's controls are showing, so a line is never hidden behind the dock, and drop back when the controls fade. Subtitles that place themselves (signs, songs at the top) are left alone.
- Apple Horror: dropdowns, the player's menus, the profile menu and search suggestions sit on a darker glass with brighter text, so they read over a busy frame or a bright sky. Sign out stays red.
- Deleting a profile now signs it out everywhere at once, instead of leaving its sign-in sessions to expire on their own.

## 1.6.5 — 2026-09-17

- Skip intro, Skip recap and a credits-timed Up next, from more places. Aurora's own detector (chapter markers, then the audio every episode of a season shares) stays the first answer for a file you own — it is measured on that very file. What it can't reach is now filled from the two public, crowd-sourced timestamp databases, SkipDB and TheIntroDB, asked by IMDb id + season + episode + runtime: STREAMED episodes (no file to analyse — they never had Skip intro before), a season of one episode, episodes where the audio pass found nothing, and recaps, which repeat nowhere and so can't be found by comparison (the button says Skip recap while you're in one). A database answer is used when its runtime match is exact or shifted, or when the two databases agree within five seconds; a lone uncertain answer is dropped — a wrong Skip button is worse than none. One polite request at a time per host, answers cached on disk for a month; only the show's id, season, episode and runtime leave the server, and `"skipDatabases": false` in config.json turns it off. Admin → Analytics counts what came from the databases.
- Timestamps go on file when a download lands: the moment an episode finishes downloading, Aurora asks the public databases about it once and saves the answer with the episode — before anyone presses Play. Watching a library episode never sends a request (the player reads the saved record); the record is only re-asked if the file changes, or weekly while the databases have nothing for it. A streamed episode asks once and the answer is cached on the server for a month, for everyone.
- Title pages on a phone: everything above Play — the kind, the title, the year / rating / age line — sits ON the cover now, and Play comes right under it. The cover is as tall as it needs to be for a long title, never less than 56% of the screen.
- Save first, then watch (elia: "make the flow of saving a movie and watching it after it downloaded a lot easier and clearer"). A film you don't own leads with one button, Save & watch: it saves the ★ BEST source to the library, tells you what happens next (with a "Stream it meanwhile" door on that sheet), then follows the download on the page — Queued, Starting, Downloading · 42%, Almost there — and turns into Play when it lands. Stream instead sits beside it, plain. In the sources list, pressing a source SAVES it (the accent SAVE rail is the same press and shows its state); a small Stream pill on each card is the side door, and it disappears once the source is downloaded. The list is headed Save to your library, and its note says why.
- Audio tracks: a multi-dub file (a torrent or a title you own) gets an Audio section in the player's settings menu — each track by language (English, Russian, Hebrew…), the release's own title when it named one, codec and channels. Picking one restarts playback at the same spot with that track (the server maps it in: a repackage at stream speed for a file the device can decode, the h264 encode otherwise); a browser can't switch tracks inside one stream, so this is how. The probe reports every audio stream's language now, and the library re-reads its files once for the same.
- Resolution badges judge by width too: a 2.40:1 film is 1920×800, and by height alone it read as 720p — which is why nearly every download said 720p. Letterboxed 1080p is 1080p now; 4K likewise.
- A page that loaded half old, half new code across a deploy (the symptom: "Importing binding name … is not found") reloads itself once instead of sitting broken.
- Genre tags on a phone are centred pills again, not tall boxes with the word at the top (the finger-height rule was stretching a label that is not a button).

## 1.6.4 — 2026-09-16

- Smoother on phones. Home drew a blurred-glass pill (STREAM, FILM, SERIES) on nearly every card — 460 live blur layers on one page — and every flick of a row re-blurred all of them, which is what made rows tile in late and scroll unevenly; the pills are a plain tint now (10 blur surfaces on the page instead of 470). Posters that come from the cache show at once instead of fading in again, so coming back to Home no longer looks like the rows are loading. The first cards of the top rows fetch their art eagerly. The sky holds its frame while you scroll. A tap no longer leaves the tapped card lifted and ringed (there is no hover on a phone, and Android kept the focus on it); chips and pills let go of their ring once the tap has done its job. The screen's rise-in on phones is a plain fade, shorter, without sliding the whole page.
- Rows remember where you were: come back from a title and the shelf you were browsing is scrolled where you left it, not snapped back to its first card. A library refresh while you look (a scan finishing, a download landing) rebuilds only the shelves that changed instead of every row.
- Search: the keyboard's Search key runs the query at once (a fast type-then-Search used to land on a blank screen while the typing pause and the lookup caught up) and drops the keyboard; a "Searching…" line stands in while nothing has arrived, then "Searching the catalogue…" under the library hits while the slower lookup is out; typo-tolerant streamable matches from the cached catalogue show instantly, before the live lookup answers; a two-letter title ("Up", "It") searches the catalogue when you press Search; a ✕ clears the box; the box is a real search field (no autocorrect "fixing" a title); a catalogue that didn't answer says so, with Try again, instead of "no results". On Movies/Shows, a search shows shimmer while it looks (it said "Nothing by that name." for the whole second the lookup was out) and the count says "Searching…". No-result lookups are about half as long: the catalogue's fallbacks run side by side.
- The ★ BEST source is a normal (full-width, gold) card in the list again — it scrolls with the others instead of staying pinned over them, which on a phone hid a third of the box. On a phone the sources box no longer scrolls inside the page (two thumbs fighting): the first six show, the rest behind one "Show all N sources" press.
- My downloads, rebuilt: one summary line up top ("2 downloading · 1 request waiting (1 on the admin) · 1 ready to play"), then Downloading now → Waiting → Ready to play → Didn't make it → Also on the server, in that order. Rows are firm cards (no frosted glass, a dark base) with a coloured edge and a bold state word — green ready, accent downloading, amber waiting, red dead — the poster larger, the release quality and provider on a sub-line, AUTO on smart-download rows, NEW on a finished one you haven't opened. Live ticks move the bar instead of rebuilding the row. A failed or canceled request has Try again (same source, one press) and Remove — Remove used to just relabel the row "Canceled"; it now clears it (a new dismiss route). Cancelling a download that is already well under way asks first. A title's Cancel stays pressed across live repaints.
- Shelves build only what fits across the screen plus a few in reserve; the rest of a row is built the moment it is scrolled, nudged or focus reaches its end (Home on a phone: 87 cards to lay out instead of 237, same shelves, nothing lost). A remembered position deep in a shelf builds the shelf first.
- Nothing jumps to the top any more when a page repaints itself: Mark watched on a title page, Reset to default / an avatar change / a sign-in in Preferences all keep your place.
- Touch targets and text: the billboard dots are thumb-sized; the smallest badges (★ BEST, SAVE, source tags) are a size up.
- Honest failure states: Home, My List and Movies/Shows say "couldn't load" with Try again instead of an empty page or "nothing here"; a title whose details won't load takes you back where you came from instead of to the retired Requests page; "Browse what's trending" on an empty search opens Movies. Deleting a profile asks first (it was one tap, no undo). The email prompt in Preferences is Aurora's own sheet, not the browser's. The "can't reach the server" strip sits above the phone's tab bar instead of on top of it. The phone's Movies/Shows search box has a ✕ too.
- The healer (Admin → Server): every minute it checks the download queue (a job with no torrent details after 12 minutes, or no progress and no speed for 15, is restarted from its staging bytes; a queue with a free slot and a job waiting five minutes is pumped; a dead progress poller is restarted), the download engine (a deaf aria2 is killed and respawned; a start that failed is no longer remembered as the answer forever — that one was compounding into "every download fails" after a while), disk on every library volume and the staging folder, orphaned staging folders (purged), the upstream catalogue / sources / artwork providers, error and warning spikes in the server's own log with the most-repeated messages named, an overdue library scan (run), the streaming client and the process itself. Each check answers ok / warn / fail in a sentence; the card shows the round, four hours of history and every action taken, and a check flipping to fail (or recovering) goes out through ntfy / Telegram when those are configured. Deterministic — no model needed.
- Player: the Subtitles, Speed and Settings menus open centred over the button that was pressed, just above the dock (one fixed spot used to serve all three — with the glass dock an island mid-screen, Speed and Settings opened a hundred pixels to the right of their buttons and into the dock). Phones keep the full-width sheet. The Back button (and the other top-bar buttons) sit on a darker base so the icon reads over a bright frame, and hover / remote focus turn them solid white — the 14% tint was invisible there. A clicked dock button no longer stays white until the next click (focus styling is for keyboards and remotes now); hover on the dock is a stronger tint.
- Russian subtitles, alongside Hebrew and English: Preferences → Subtitles offers Russian as the preferred language, the player recognises Russian tracks and fetches one for a title you own that lacks it, streamed titles and downloads get Russian tracks from the providers too, and a Windows-1251 file decodes as Cyrillic instead of a screen of Hebrew (the same bytes are one alphabet in one code page and the other in the other — both are tried and the one with real letters wins).
- Title pages on a phone: less air above the title — the art band is half the screen instead of 58%, the title starts higher.
- Title pages on a phone, laid out again: the poster fills the top of the screen and dissolves into the page, the title sits over its lower edge, then one meta line, one full-width Play (or Continue / Stream now), a row of equal icon tiles for the rest (Trailer, My List, Save offline, Download, Mark watched…), a three-line synopsis with More, then genres and the rating card. The small floating poster beside empty space, and the wall of wrapping buttons, are gone. Every look; the synopsis gets More / Less on wide screens too (it used to be cut at five lines with no way to read on).
- Title pages: the hero is about a sixth taller (a real band of art above the title) on desktop and phone alike. My downloads keeps each row's node when a job moves between sections, so posters never reload on a state change.
- Under the hood: posters cached on the device expire after a week (a replaced cover shows up) and the cache is capped at 800 entries (it grew forever); a catalogue fallback that hasn't answered in 4 seconds answers nothing; a dead server is reported in about a second instead of two and a half; a committed search is remembered at once.

## 1.6.3 — 2026-09-14

- Aurora TV 5.0.0: everything the website learned this month, on the Streamer. Watch parties (start one from the player's 👥 button, join from the Home billboard pill or Settings → Join a watch party; the host's Up next carries the room along); trailers — a Trailer button on every title page and, after six seconds on the home billboard, the trailer plays muted over the art with an Unmute button (Settings → Playback to turn it off); Skip intro from the household's marks or the server's own detection, Up next at the detected credits, gear-menu marking and "Ignore the detected intro"; a resume card with the frame you stopped on and Start over; subtitles fetched in your preferred language when a title lacks them; a New page (nav dot until seen); My downloads; Report a problem (with the app version, the TV model and the last errors); usage stats (device "tv") with a Privacy toggle; the next screen warmed while you look at this one; a peek sheet on a held OK. Google sign-in on the TV can request access in one press when no profile is linked yet. Subtle glass touches: lit progress heads, glass panels and toasts.
- Aurora TV updates itself: when a newer build is published the TV offers it on Home and under Settings → This TV, downloads it from the server and hands it to Android's installer — no computer, no sideloading tool. First time, Android asks once to allow it.
- Aurora TV 5.0.1: the update offer is a popup you have to answer, not a chip in the corner — it opens on Home every time you come back to it and every half hour while you browse, and Later only buys ten minutes. Louder card too: the accent edge and a deeper backdrop. Fixed: after one successful in-app update, the next one could show Android's old "App installed" screen and install nothing — the installer's leftover task swallowed the request; every install now gets a fresh installer.
- My downloads (web and TV): a request the admin removed, or whose file has since left the library, disappears from the page at once instead of sitting there as "Finished — indexing…"; the page shows your own downloads first and what the rest of the house has in flight underneath.
- Apple Horror's sky on desktop paints its stars on a full-resolution layer — points, not blocks — while the curtains keep their soft low-resolution blur.

## 1.6.2 — 2026-09-14

- Desktop polish (Apple Horror): a source card is one glass surface — the play area and the SAVE / DEVICE / OFFLINE rails sit inside it and share its corners (each used to draw its own rounded box, and the offline button was a loose circle); a failed download rail says RETRY. The player's title pill is a rounded rectangle instead of a capsule around three lines. Preferences rows span the card and their buttons line up with the home-row editor's controls.
- The next title is ready before you tap it: after Home paints, the two most recent Continue Watching titles that aren't effectively finished, and the most recent series still in progress, get their page warmed (record, metadata, art) — quietly, at idle, one every 700ms. Hovering, focusing or pressing any card warms that title's page; hovering Play on a title you own starts the server side of playback (the jit index or copy job) so the first frame is closer when the tap lands. Every prefetch is low priority, skipped on data saver, a 2G connection, a hidden tab, offline, or while a film is playing.
- Usage stats: which screens, features and play paths get used, and how long they took to appear — a few bytes each, batched every 20 seconds, sent to this server only. Admin → Analytics shows them (screens with time-to-painted, features, play starts by path, nav taps, client errors) with a Copy stats button that puts the whole summary on the clipboard as text. Each profile can turn it off under Preferences → Privacy. Never what you search for or type.
- Screensaver: come back to Aurora after 90 seconds or more in another tab (or on the phone's home screen) and the saver greets you until the first input. It now arms on every screen — a title page, Movies, the New and AI tabs, Preferences — not only Home; never over a film that is playing (a paused one is fine), never under a sheet or the profile door. A quick tab hop stays invisible.

## 1.6.1 — 2026-09-14

- Phone QA pass on Apple Horror. Home: the billboard dots sit under Play/Details instead of on their bottom edge (they were stealing the tap). Player: the subtitles/speed/settings menu is a full-width sheet above the two-row dock (it used to hang 42px off the left edge and over the controls); Up next, Skip intro, the intro-marking chip and the resume card float above the dock too, and the dock is a plain tint on phones (no live blur over video). Peek sheet: square bottom corners where it meets the screen edge. Title pages: episode cards give the title room (smaller still, tighter gaps, the runtime back on the sub-line), the season pills scroll on their own with the season actions wrapped under them, the owned source row keeps its title, one CC badge instead of two. Search suggestions keep the whole title (the library mark is a green tick). Posters are 150px and wide cards 264px on phones so a third card peeks in. Pills, chips and rating stars are finger-sized; toasts clear the home indicator.
- Preferences: settings rows are rows again (no box inside the section box) in Playback, Offline, Subtitles and the home-row editor; the Shown/Hidden toggle is a pill; the changelog note lines up. New page: the button never touches the text above it and the footer buttons stop wrapping their labels on phones.
- Faster on weak phones and slow connections: one minified stylesheet instead of six render-blocking ones; the browse, search, requests, Wrapped, taste, AI and New screens load on first visit (warmed after boot); the sky starts once the page is idle, paints at a quarter resolution and 12 fps on phones, and sleeps while the player is open; artwork is served at the size it is drawn (a 1.3 MB catalogue backdrop is ~80 KB on a phone; a 200 KB poster ~30 KB); the hidden hero poster and picks no longer download; one changelog request instead of four; a real robots.txt and a page description. The next screen is fetched while you read this one: once Home is up and the browser is idle, My List, Movies and Shows warm their data quietly (about 22 KB in all, one request every half second), and hovering, focusing or touching a nav link warms that page at once — so the first tap on a tab paints from memory. Never on data saver, a 2G connection, or in a hidden tab. Lighthouse (mobile, the door): performance 78 → 97, accessibility 94 → 100, LCP 4.8 s → 2.3 s, bytes 267 KB → 127 KB.

## 1.6.0 — 2026-09-14

- A "New" tab in the nav (Apple Horror): what Aurora can do now and how to use it — a card per feature with a small living cue, one plain sentence, a How, and a button that takes you there. The tab carries a dot until you've seen this version's page; on phones it lives in the profile menu.
- Trailers in the hero (Apple Horror): a title that sits on the billboard for three seconds cross-fades from its art to its trailer, streamed straight from YouTube, muted, for 25 seconds — then back to the art and on to the next pick. Press Unmute for sound and the trailer runs 50 seconds before easing out. A dot, a swipe, scrolling past or hiding the tab ends it at once. Off on data saver, reduce-motion and the classic look; off by default on phones (Preferences → Playback → Trailers in the hero).
- The screensaver now also takes over a film left paused for three minutes, exactly as it does on Home; any input or playback resuming wakes it, and the frame is where you left it.
- Hero: a slab again, 12px in from the edges, a little taller, brighter art, the buttons level with the dots. The sliding highlights across glass surfaces are gone; hovered cards keep the ring without the halo; the season picker sits inside the page margin; greys are brighter.

## 1.5.1 — 2026-09-14

- QA pass, 23 fixes. Peek: a Discover title offers Open (not a Play that went nowhere), an episode's Details opens its show, focus returns to the card, no iOS image sheet under a hold. Watch parties: the host stays host across Up next, a guest never advances on its own. The player ignores its shortcuts while a sheet or text field has the keyboard, and sheets and toasts show inside fullscreen. Confirm and Join sheets trap remote focus; Join is a centred sheet with a four-character code. Downloads' Cancel keeps its button after a failure. The classic look's player dock lays its groups out inline again. Title pages: no stray "0" on an episode without a duration, the season island scrolls on phones, the phone puts the actions before the rating card and keeps a smaller poster. Phone dock: transport on one row, tools on the next.
- Server: problem reports store only the fields they need and the admin broadcast is slim; the subtitle fetch coalesces library rescans and rejects prototype-key languages; intro detection fingerprints cooperatively (never a one-second block), reads chapters asynchronously, prunes entries for deleted episodes, and tells the watchdog it's busy; the watchdog never restarts twice within fifteen minutes, ignores lag while the server is legitimately working, counts ffmpeg from the spawners on every platform, and flushes stores at the last moment; jit's soft heal spares producers anyone is waiting on; play-mark log lines are sanitised; pm2 counts a death within 10s of boot as a crash.

## 1.5.0 — 2026-09-14

- Apple Horror, tightened: the home hero is full-bleed and taller, sits behind the floating nav, and its art is sharp from the first frame; the Tonight row is gone — Continue Watching is Continue Watching again, and parties live in their own strip; the quiet dots are back instead of the picks panel; the sky moves faster and its curtains cover the whole height.
- One glass everywhere: every raised surface — sheets, menus, settings cards, episode and source rows, the title page's side card and season island — is the nav island's material (blur 7px, the same fill and edge light). The title page's art blur dropped from 50px to 1px.
- Title pages redesigned for the new look: a chip row, a big title, glass action pills, a side card with your rating and what's on the server, a season island, and episode cards with stills, "EPISODE N · MIN" kickers and progress.
- Player dock rebalanced: volume on the left, transport in the middle, tools on the right. The title pill up top keeps resolution, HDR and sound and drops the codec and CC.
- Nav links no longer flash white when the mouse leaves them (pointer focus is drawn like hover; only keyboard focus gets the strong ring).
- Faster starts for files on disk: HEVC in MKV goes straight to the copy stream instead of gambling on direct play and stalling; the decode-stall watchdog decides in 3 seconds instead of 6; every library start now logs its steps under [play] in the server log (mount → path → first frame, with milliseconds) so a slow start can be read, not guessed.
- Watchdog and self-heal: every 20 seconds the server checks memory, event-loop lag and ffmpeg children. Under pressure it drops rebuildable caches and stops idle transcoders; if memory keeps climbing or the loop is stuck it restarts itself cleanly under pm2. Admin → Server has a Health card with the numbers, the events, and a Heal now button.
- Report a problem: profile menu → Report a problem (or the player's gear menu). A few words from you, and the screen, the title playing, the look, the browser, the app version, the player's start-up marks and the page's last errors come along by themselves. Admin → Moderation lists them; the admin's phone gets a push.
- Performance, same picture: the glass sheen moves by transform instead of repainting every surface each frame; ordinary buttons no longer carry a backdrop blur each; rows and grids below the fold skip layout until they scroll near; the sky paints at 20 fps.

## 1.4.0 — 2026-09-14

- Auto-subtitles: pick a language under Preferences → Subtitles and it follows your profile to every device. When a title you own doesn't have it, Aurora fetches one from the subtitle providers in the background, saves it next to the file for everyone, and switches it on the moment it lands.
- Hold any card (or right-click it) for a peek sheet: art, what it is, how much is left, the synopsis, and Play / Details / My List right there. Back, the backdrop or ✕ puts you exactly where you were.
- Phone: double-tap the left or right of the picture to skip 10 seconds, with a ripple where your finger landed. Dragging the scrubber ticks under your finger where the intro ends and the credits start — those points are also drawn on the bar.
- Player controls step aside after 2.4 seconds of nothing moving, and come straight back on any motion — finger, wheel, key or remote, not only the mouse.
- Desktop: the first visit gets one quiet hint that ? opens the keyboard shortcuts.
- Smart downloads explains itself the first time it queues an episode, and every such toast has Cancel on it.
- Up next for a streamed show lands on the exact episode with its sources open.
- Watch parties on a transcoded or torrent stream tolerate more drift before re-seeking, so a guest on a slower stream stops restarting its pipeline every few seconds.
- "Clear intro marks" has Undo, and the admin page shows who marked an intro and when.
- Trailers: several trailers get a chooser; a device with no internet is told why the trailer stays black.
- Series pages get two new shelves when a TMDB key is set: More from the creator, and More on the network.
- The Discover storefront (trending + catalogue search) is reachable again from a search with no results, and uses the app's own API client.
- Wrapped shows a greyed-out preview of the real cards until there's something to wrap.
- Save offline can be cancelled with a second press, and its percentage counts the bytes that actually landed.
- Taste: the first two rows of posters load eagerly.
- Admin: every table sorts by its headers, ← → walk the tabs, irreversible actions (ban, kick, decline, remove, broadcast, pull) ask first, the banned-IPs table has headers, server errors say so instead of leaving a pane blank, and Analytics has a Skip intro card: episodes analysed, intros and credits detected, marks made by hand.

## 1.3.0 — 2026-09-14

- "Apple Horror" is now the default look for everyone. The first time a profile opens Aurora after the update, one small note says the classic look is a switch away (Preferences → Appearance → Look) — shown once, then never again.
- Skip intro and Up next got real detection: after a scan, Aurora listens to the first ten minutes and the last four of every episode, fingerprints the audio, and finds the stretch that repeats across the season (the theme) and the stretch shared at the end (the credits). Chapters named "Intro" / "Credits" win when a file has them; anything you mark by hand still beats both. Needs ffmpeg on the server; runs quietly in the background.
- The Up next card now appears when the credits actually start, not at a fixed number of seconds before the end.
- Motion, everywhere the new look lives: menus pop, buttons squash on press, lists and cards rise in as they arrive, the LIVE badge breathes, "ready" pills land, skeletons shimmer, the scrubber head grows under the finger, focus glides between controls. All of it steps aside for "reduce motion".
- A toast the moment smart downloads queues the next episode, so a new row on the Downloads page is never a mystery.
- The three "get this somewhere" buttons say what they do on hover: Save (to the server library, for everyone), Download the file (to this device), Save offline (inside Aurora, plays with no server).
- Watch parties survive Up next: when the host's player rolls into the next episode, everyone follows and the party keeps its code. The 👥 button now explains what a party is (and that it shows on everyone's Home) before it starts one. Back with guests in the room asks for a second press.
- Skip intro: a detected intro that's wrong can be ignored for that show (gear → Skip intro), and marking one by hand is two taps on the video — "Mark intro start", then an "Ends here" chip — instead of a trip back through the menu.
- "Start over" on the resume card really starts over on transcoded files, and resume is announced once, not after every seek.
- Your own downloads can be cancelled from My downloads while they're still on their way; My downloads is always one press away in the profile menu.
- Save offline asks first, with the size it will take and whether it's the original file or a 720p copy; saved subtitles now actually play offline.
- Preferences has an Offline card that says where offline copies can live (https or localhost) — and on plain http the Saved entry and the "Saved titles still play" link stay out of the way instead of leading to a dead end.
- The TV pairing page is a proper centered card in both looks.

## 1.2.0 — 2026-09-14

- A second look, "Apple Horror": glass chrome floating over a living aurora sky, a hero that's a lens, a Tonight row that carries what landed and who's watching, a player dock, and a phone tab bar. Pick it per profile under Preferences → Appearance → Look; the classic look stays exactly as it was.
- Format badges everywhere a file is described: 4K, Dolby Vision, HDR10, Dolby Atmos, TrueHD, DTS:X, channel count, HEVC/AV1, subtitles — read from the file itself (the scanner now probes colour transfer, Dolby Vision side data and audio profiles).

## 1.1.0 — 2026-09-13

- Downloaded titles always play the file on disk, never the torrent — from Continue Watching, Up Next, deep links and the detail page.
- One watch history per title: an episode streamed on Monday and downloaded on Tuesday resumes where you left it, and dismissing it dismisses it everywhere.
- Detail pages open instantly for anything in the library; cast, backdrop and episode titles fill in as they arrive.
- The sources list explains itself: the ★ BEST pick says how it will go ("starts in about 4s · 1080p · 1.0 GB"), the others say what they trade away.
- My downloads (the nav pill): your own requests — ready to play, on their way, waiting for approval — and a green "✓ ready" that stays until you open the title.
- Franchise and "More from <director>" shelves on movie pages (needs a TMDB key).
- Trailers on the detail page.
- Admin log can be filtered by subsystem and copied in one press.
- Smart downloads: two-thirds into an episode, the next one starts downloading to the server (off per profile in Preferences → Playback).
- Resume shows the frame you stopped on — on the title page's Resume button and in the player.
- Watch parties: start one from the player (👥), share a four-letter code, and everyone's play, pause and seek stay in step.
- Offline on your phone: "Save offline" on any title you own keeps a phone-playable copy on the device; the app and your saved titles work with no server in reach. Needs Aurora on an https address (browsers allow offline storage only there).
- This "What's new" card, with the app's version, under Preferences.

## 1.0.0 — 2026-08-27

- Downloads page in the admin panel: needs you / in flight / on disk, with per-episode deletion.
- Full-timeline VOD streaming for library MKVs and torrents (seek anywhere, Apple fullscreen keeps the whole timeline).
- Disk guard: streaming refuses loudly at 2GB free instead of failing mid-play.
