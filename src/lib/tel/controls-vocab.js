// The control ids (docs/analytics.md): id -> which apps tag it ("w" the site, "t" the TV app).
// test/tel-contract.test.js reads the sources and fails when this list and the tags
// (`data-ui="…"` / `uiHit("…")` on the site, `uiId="…"` on the TV) disagree.
"use strict";
module.exports = {
  // actions
  "actions.pick": "tp",
  // browse
  "browse.category.pick": "wp",
  "browse.chip.pick": "w",
  "browse.filter.clear": "wp",
  "browse.genre.open": "w",
  "browse.genre.pick": "t", // a word over Movies and Shows
  "browse.here": "t", // only what is on this server
  "browse.loadmore": "w",
  "browse.option.pick": "wt",
  "browse.retry": "tp",
  "browse.sort.open": "wt",
  "browse.surprise": "wtp",
  "browse.unwatched": "wtp",
  // children mode (the account's own switch: public/js/childmode.js, tv-native src/childMode.ts + its sheets — docs/children-mode.md)
  "child.age": "wtp", // an age chip (Who is watching?)
  "child.forgot": "wtp", // Forgot the passcode? / Turn off with the password
  "child.google": "w", // Forgot: Use Google
  "child.off": "wtp", // Leave Children mode
  "child.on": "wtp", // Turn on
  "child.open": "wtp", // the line that opens it (menu, More, Settings)
  // choose (Help me choose)
  "choose.again": "t", // Help me choose: Not this
  "choose.back": "t", // the one before it
  "choose.kind": "t", // anything, a film, a show
  "choose.more": "t",
  "choose.open": "t",
  "choose.play": "t",
  "choose.together": "t", // Choose with others
  // calendar (the Calendar screen: public/js/screens/calendar.js, tv-native screens/Calendar.tsx, phone/screens/Calendar.tsx)
  "calendar.day": "wtp", // a day of the month grid
  "calendar.month": "wtp", // the previous / next month arrows
  "calendar.next": "wp", // the Next up line
  "calendar.open": "wtp",
  "calendar.play": "wtp",
  "calendar.retry": "wp",
  "calendar.save": "wp",
  "calendar.tab": "wp",
  "calendar.today": "wtp", // back to today
  "calendar.view": "wp", // the Month / List switch
  // card
  "card.open": "wtp",
  "card.remove": "w",
  "card.hh.add": "w", // household recommendations: the "+" on a recommended card
  "menu.details": "t", // the menu of a card (hold OK)
  "menu.dismiss": "t", // Not for me
  "menu.mylist": "t",
  "menu.play": "t",
  "menu.recommend": "t",
  "menu.remove": "t",
  "menu.watched": "t",
  // detail
  "detail.download.cancel": "wtp",
  "detail.download.device": "w",
  "detail.episode.download": "w",
  "detail.episode.offline": "wp",
  "detail.episode.wish": "wp", // offline wish: an episode on its way, saved to this phone when it lands
  "detail.episode.play": "wtp",
  "detail.episode.replace": "wt",
  "detail.episode.playontv": "w", // [phone-remote]
  "detail.episode.watched": "wt",
  "detail.follow": "wtp",
  "detail.franchise": "wtp", // "Part of … · 12 of 34 — Watch in order" (franchise order, 2026-11-09)
  "detail.hh.dismiss": "wtp", // "Not for me" on a recommended title
  "detail.more": "wt", // a title's More: the menu with the rest of its actions
  "detail.mylist": "wtp",
  "detail.offline": "w",
  "detail.offline.choose": "wp", // a show's "Choose episodes" (offlineChoose.js / phone offline/ChooseSheet.tsx)
  "detail.offline.wish": "wp", // offline wish: "This device too" beside a download on its way
  "detail.play": "wtp",
  "detail.replace": "wtp",
  "detail.playontv": "w", // [phone-remote]
  "detail.rate": "t", // How was it?: Loved it, It was good, Not for me
  "detail.recommend": "wtp",
  "detail.restart": "wtp",
  "detail.rollagain": "w",
  "detail.save": "w",
  "detail.season.open": "wt",
  "detail.season.pick": "tp",
  "detail.season.watched": "tp",
  "detail.source.download": "wtp",
  "detail.source.pick": "t",
  "detail.source.play": "wtp",
  "detail.sources": "wtp",
  "detail.sources.fold": "wt",
  "detail.sources.more": "w",
  "detail.sources.retry": "w",
  "detail.synopsis.more": "w",
  "detail.trailer": "wtp",
  "detail.trailer.close": "w",
  "detail.trailer.pick": "w",
  "detail.watched": "wtp",
  "detail.xray": "wtp",
  // downloadpicker
  "downloadpicker.confirm": "w",
  // downloads
  "downloads.another": "wt",
  "downloads.all": "t", // the rest of a long list
  "downloads.cancel": "wt",
  "downloads.offline.save": "wp", // a ready download saved to this device
  "downloads.offline.wish": "wp", // a download on its way: "This device too"
  "downloads.open": "wt",
  "downloads.play": "w",
  "downloads.remove": "wt",
  "downloads.retry": "wt",
  "downloads.row": "tp",
  // franchise (the franchise page, #/franchise/:id)
  "franchise.entry": "wtp",
  "franchise.order": "wtp",
  "franchise.play": "wtp",
  "franchise.save": "wtp",
  // home
  "home.hero.details": "wtp",
  "home.hero.more": "t", // the menu of the title on top
  "home.hero.mute": "w",
  "home.hero.party": "t",
  "home.hero.pick": "w",
  "home.hero.play": "wtp",
  "home.retry": "wp",
  "home.hh.all": "wt", // "Show all recommended"
  "home.wrapped": "wtp", // the Wrapped season shortcut on Home: gone at 2027-01-01 Israel time (public/js/wrappedPromo.js, tv-native src/wrappedSeason.ts)
  "home.wrapped.hide": "w",
  "home.switchprofile": "t",
  // mylist
  "mylist.filter": "p",
  "mylist.calendar": "t", // Coming up: the calendar
  // nav
  "nav.ai": "wt",
  "nav.calendar": "wt", // the Calendar: the website's nav, the TV's rail (phones: More)
  "nav.downloads": "w",
  "nav.getapps": "w", // the profile menu's "Get the apps" (/install)
  "nav.home": "wtp",
  "nav.movies": "wtp",
  "nav.mylist": "wtp",
  "nav.more": "wp", // the More of the phone website's tab bar (js/navmore.js) and of the phone app
  "nav.new": "w",
  "nav.profile": "wtp",
  "nav.remote": "wp", // [phone-remote] (phone: the top bar's TV button while a TV is on)
  "nav.saved": "w",
  "nav.search": "wtp",
  "nav.settings": "wtp",
  "nav.shows": "wtp",
  // more (the menu behind the tab bar's More: the phone website's side menu, js/navmore.js, and the phone app's More sheet, the same lines)
  "more.apps": "wp",
  "more.calendar": "wp",
  "more.children": "wp",
  "more.downloads": "wp",
  "more.home": "wp",
  "more.household": "wp",
  "more.list": "wp",
  "more.movies": "wp",
  "more.new": "wp",
  "more.pair": "wp",
  "more.party": "wp",
  "more.pick": "wp",
  "more.profile": "wp",
  "more.remote": "wp",
  "more.report": "wp",
  "more.saved": "wp",
  "more.search": "wp",
  "more.settings": "wp",
  "more.shows": "wp",
  "more.taste": "wp",
  "more.wrapped": "wp",
  // newpassword
  "newpassword.signout": "tp",
  "newpassword.submit": "tp",
  // offline (the size sheet "Save to this device — which size?": tv-native/src/phone/offline/SizeSheet.tsx;
  // "Choose episodes": public/js/offlineChoose.js and the phone's ChooseSheet.tsx)
  "offline.choose.all": "wp", // Select all (the season shown)
  "offline.choose.cancel": "wp", // Not now
  "offline.choose.clear": "wp", // Clear (the season shown)
  "offline.choose.pick": "wp", // an episode ticked / unticked
  "offline.choose.save": "wp", // "Save N episodes"
  "offline.choose.season": "wp", // the season switch inside the sheet
  "offline.choose.size": "wp", // the size, once for all of them
  "offline.always": "p", // "Always use the size I pick"
  "offline.notnow": "p",
  "offline.scope.pick": "p", // a wish: "And every new episode of season N" / "…of this show"
  "offline.size.pick": "p", // a size row (Original, 1080p, 720p, 480p)
  "offline.sound.pick": "p", // a sound chip (one copy, one sound)
  // party
  "party.join": "tp",
  // peek
  "peek.close": "w",
  "peek.hh.dismiss": "w",
  "peek.recommend": "w",
  "peek.details": "w",
  "peek.mylist": "w",
  "peek.play": "w",
  "peek.playontv": "w", // [phone-remote]
  "peek.remove": "w",
  // pick
  "pick.another": "wp",
  "pick.example": "wp",
  "pick.go": "wp",
  "pick.open": "wp",
  "pick.option": "wp",
  // player
  "player.airplay": "w",
  "player.audio.dialogue": "wtp",
  "player.audio.night": "wtp",
  "player.audio.normal": "t",
  "player.audio.pick": "wtp",
  "player.autoplay": "p",
  "player.back": "tp",
  "player.end.like": "t",
  "player.end.rate": "t",
  "player.end.tell": "t",
  "player.episodes.open": "t",
  "player.episodes.pick": "t",
  "player.episodes.season": "t",
  "player.fullscreen": "w",
  "player.mute": "w",
  "player.next": "wtp",
  "player.offline": "w", // the settings menu's "Save to this device" row
  "player.party": "wtp",
  "player.party.end": "tp",
  "player.party.handover": "wtp",
  "player.party.react": "wtp",
  "player.party.share": "wp",
  "player.party.start": "wtp",
  "player.party.tapjoin": "w",
  "player.pip": "w",
  "player.playpause": "wp",
  "player.playontv": "w", // [phone-remote]
  "player.quality.pick": "wt",
  "player.recommend": "w", // a film's credits card
  "player.replace": "wtp",
  "player.report": "tp",
  "player.retry": "wtp",
  "player.scrub": "wt",
  "player.seek.back": "wp",
  "player.seek.fwd": "wp",
  "player.settings.open": "wtp",
  "player.skipintro": "wtp",
  "player.skipintro.always": "t",
  "player.skipintro.undo": "tp",
  "player.sleep.off": "tp",
  "player.sleep.pick": "t",
  "player.slowstart.lower": "tp",
  "player.slowstart.wait": "tp",
  "player.speed.open": "wp",
  "player.speed.pick": "wtp",
  "player.stall.lower": "tp",
  "player.stall.retry": "tp",
  "player.startover": "wtp",
  "player.stillwatching.done": "wtp",
  "player.stillwatching.keep": "wtp",
  "player.subtitles.another": "t",
  "player.subtitles.nudge": "t",
  "player.subtitles.open": "wtp",
  "player.subtitles.others": "t",
  "player.subtitles.pick": "wtp",
  "player.subtitles.resync": "wtp",
  "player.subtitles.style": "wtp",
  "player.subtitles.timing": "t",
  "player.subtitles.undo": "wtp",
  "player.undoseek": "tp",
  "player.franchise.dismiss": "wtp", // the end card's next film in a franchise
  "player.franchise.open": "wtp", // …when it is a show: Open / Choose episode
  "player.franchise.play": "wtp",
  "player.franchise.save": "wp",
  "player.upnext.dismiss": "wtp",
  "player.upnext.play": "wtp",
  "player.versions": "t",
  "player.wrong": "t",
  "player.xray": "wtp",
  // profile
  "profile.add": "wp",
  "profile.gate.close": "w",
  "profile.pick": "wtp",
  "profile.pin.submit": "tp",
  "profile.save": "wp",
  "profile.unlock": "wtp",
  // household (the "Show all recommended" page)
  "household.filter": "w",
  "household.tab": "wt",
  // rating
  "rating.star": "wp",
  // remote (the phone as a remote, #/remote) [phone-remote]; "p": the phone app's remote is the same screen (2026-11-11)
  "remote.audio": "wp",
  "remote.back": "wp",
  "remote.close": "wp",
  "remote.continuehere": "wp", // [play-on-tv] Continue on this phone
  "remote.device.open": "wp",
  "remote.device.pick": "wp",
  "remote.dpad": "wp",
  "remote.home": "wp",
  "remote.more": "wp",
  "remote.mute": "wp",
  "remote.next": "wp",
  "remote.padmode": "wp",
  "remote.play": "wp",
  "remote.playpause": "wp",
  "remote.rename": "wp",
  "remote.seek": "wp",
  "remote.sheet.pick": "wp",
  "remote.skip": "wp",
  "remote.stop": "wp",
  "remote.subdelay": "wp",
  "remote.subtitles": "wp",
  "remote.view": "wp",
  "remote.volume": "wp",
  // recommend (the Recommend sheet)
  "recommend.close": "wp",
  "recommend.person": "wt",
  "recommend.send": "wtp",
  // report
  "report.peek": "wtp", // "See what will be sent"
  "report.send": "wtp",
  // replace ("Problem with this copy? → Get another version")
  "replace.cancel": "wtp",
  "replace.cancel.ask": "p", // Cancel on "on its way": the next sheet asks (the site asks with its shared confirm sheet)
  "replace.early": "p", // "Download it anyway" on a pre-release copy (the site asks with its shared confirm sheet)
  "replace.next": "wp", // the last try ended: Pick another version
  "replace.other": "wp", // the last try ended: Something else is wrong
  // "Other": a few words first, then the question (Jesse's report, 2026-11-08)
  "replace.other.another": "wp", // Yes — pick another version
  "replace.other.next": "wp", // the words are in: Next
  "replace.other.note": "w", // the field (the TV's and the phone's is a TextInput, not tagged)
  "replace.other.send": "wtp", // No — just send it (a report, nothing downloads)
  "replace.other.voice": "p", // Say it: the microphone
  "replace.pick": "wp",
  "replace.reason": "wtp",
  // row
  "row.arrow": "w",
  // saved
  "saved.clear.watched": "wp", // On this device: "Remove watched" (Undo on the line that follows)
  "saved.job.cancel": "p", // a save on its way: Cancel (what it had goes)
  "saved.job.dismiss": "p", // a save that didn't make it: Dismiss
  "saved.job.pause": "p", // a save on its way: Pause (what is saved stays)
  "saved.job.resume": "p", // a paused save: Resume (carries on from where it was)
  "saved.job.retry": "p", // a save that didn't make it: Retry
  "saved.next.save": "wp", // under a show: "Choose episodes"
  "saved.offer.save": "w", // nothing saved yet: one of the titles worth saving
  "saved.pack": "w", // "Pack for a trip" (opens the sheet)
  "saved.pack.go": "w", // the sheet: pack what is ticked
  "saved.pack.length": "w", // the sheet: how long the trip is
  "saved.pack.pick": "w", // the sheet: a title ticked / unticked
  "saved.play": "wp",
  "saved.play.next": "wp", // a show's card: play the episode that is next
  "saved.remove": "wp",
  "saved.remove.show": "wp", // a show's card: all its episodes off this device
  "saved.rest.open": "wp", // a title page with no connection: "On this device"
  "saved.rest.play": "wp", // a title page with no connection: play the copy on this device
  "saved.rest.retry": "wp", // a title page with no connection: "Try again"
  "saved.smartnext": "wp", // the "Keep the next episode ready" switch
  "saved.wish.cancel": "wp",
  "saved.wish.dismiss": "wp",
  // search
  "search.clear": "wp",
  "search.best.more": "t", // the title that was meant, large
  "search.best.mylist": "t",
  "search.best.play": "t",
  "search.choose": "t",
  "search.example": "t", // a sentence to try
  "search.person.open": "t",
  "search.recent.forget": "t",
  "search.recent.pick": "wtp",
  "search.retry": "wtp",
  "search.suggestion.pick": "wp",
  "search.voice": "wtp",
  "search.voice.lang": "wtp",
  // settings
  "settings.accent": "w",
  "settings.autoplay": "tp",
  "settings.av.fps": "t", // Match frame rate (TV round 2026-10-19; the site shows it under "On the TV" with settings.toggle)
  "settings.av.surround": "t", // Surround sound
  "settings.done": "w",
  "settings.downloads": "tp",
  "settings.genre": "p",
  "settings.group": "t", // a group in the list at the left
  "settings.history": "t", // What you've watched
  "settings.history.clear": "t",
  "settings.history.open": "t",
  "settings.history.remove": "t",
  "settings.hh.mute": "wtp", // Recommendations: Mute / Muted
  "settings.hh.sent": "p", // Recommendations: What you sent (the site's is settings.link)
  "settings.hh.toggle": "tp", // Recommendations from the household (the site's is settings.toggle)
  "settings.link": "w",
  "settings.party": "tp",
  "settings.ready": "tp", // Tell me when it's ready (the person's; the site's is settings.toggle)
  "settings.report": "tp",
  "settings.rows.hide": "w",
  "settings.signout": "tp",
  "settings.skipintros": "t",
  "settings.smartnext": "t", // Have the next episode ready
  "settings.sound": "t", // How a film sounds
  "settings.taste": "tp",
  "settings.tidy": "t", // Tidy up after me
  "settings.tvauto": "t", // Automatic for this TV: the switches show only when it is off
  "settings.wrapped": "t", // Settings: Your Aurora Wrapped (the phone has its own: phone.settings.wrapped)
  "settings.subs.auto": "tp",
  "settings.subs.bg": "t",
  "settings.subs.color": "t",
  "settings.subs.lang": "tp",
  "settings.subs.pos": "t",
  "settings.subs.size": "t",
  "settings.subs.weight": "t",
  "settings.theme": "w",
  "settings.toggle": "w",
  "settings.tvname": "t", // [phone-remote]
  "settings.update": "tp",
  "settings.usagestats": "tp",
  "settings.whatsnew": "t",
  // taste (the swipe picker, #/taste)
  // "What do we watch tonight?" (screens/group.js, TV and phone GroupPick.tsx)
  "group.open": "wp",
  "group.start": "wp",
  "group.join": "wtp",
  "group.option": "wtp",
  "group.deal": "wtp",
  "group.yes": "wtp",
  "group.maybe": "wtp",
  "group.no": "wtp",
  "group.undo": "wtp",
  "group.add": "wtp",
  "group.also": "t", // You also liked
  "group.more": "t", // the lobby's More
  "group.extend": "wtp",
  "group.finish": "wtp",
  "group.play": "wtp",
  "group.next": "wtp",
  "group.again": "wtp",
  "group.leave": "wtp",
  "group.end": "wtp",
  "group.howto": "wp",
  "group.tutorial.next": "wp",
  "group.tutorial.skip": "wp",
  "group.screen": "w", // a big screen: swipe here too / only show the code and the result
  "group.votehere": "wt", // the room's screen takes a seat of its own (the TV: vote with the remote)
  // "Let Aurora pick" (2026-11-29: the AI reads everyone's taste and vibe)
  "group.ai": "wtp", // Let Aurora pick (lobby, result, no match) / Change the vibe
  "group.vibe": "wtp", // a vibe chip
  "group.vibe.done": "wtp", // That's my vibe
  "group.vibe.any": "wtp", // Anything is fine
  "group.vibe.change": "wtp", // Change my vibe (said already)
  "group.ask": "wtp", // Ask Aurora now (host) / Something else (the AI's picks)
  "group.swipe": "wtp", // Swipe instead
  "taste.back": "wp",
  "taste.done": "wtp",
  "taste.edit": "wp",
  "taste.key": "w",
  "taste.love": "wtp",
  "taste.more": "wtp",
  "taste.nope": "wp",
  "taste.search": "t", // Look for one
  "taste.skip": "wp",
  "taste.swipe": "wp",
  "taste.undo": "wp",
  "taste.unnope": "wp",
  // signin
  "signin.getapps": "w", // "Get the apps" at the foot of the sign-in / request-access card
  "signin.mode.google": "t",
  "signin.mode.qr": "tp",
  "signin.mode.typed": "p",
  "signin.submit": "tp",
  // state
  "state.action": "t",
  // story (the Aurora Play story frame: public/js/play/story.js — Wrapped and any other story;
  // on the TV the same three moves of screens/Wrapped.tsx: Right or OK, Play/Pause, Left)
  "story.close": "wp",
  "story.next": "wt",
  "story.pause": "wtp",
  "story.prev": "wt",
  "story.skip": "wp", // Skip to the summary
  // toast
  "toast.action": "p", // the button on a toast (Undo after a Remove)
  // update
  "update.install": "tp",
  "update.later": "tp",
  "update.restart": "t",
  "update.retry": "t",
  // whatsnew
  "whatsnew.go": "wt",
  "whatsnew.earlier": "t",
  // wrapped (Aurora Wrapped, #/wrapped: public/js/screens/wrapped.js)
  "wrapped.all": "wp", // the story's finale: All the numbers
  "wrapped.browse": "w", // Back to browsing / Find something to watch
  "wrapped.done": "t", // the TV story's finale (and its empty page): Done
  "wrapped.replay": "wtp",
  "wrapped.retry": "wt",
  "wrapped.share": "wp", // Share / Save the picture (the summary card)
  "wrapped.story": "wp", // the page's Play the story
  // xray
  "xray.more": "w",
  // phone — the Android phone app's own controls (tv-native/src/phone)
  "phone.browse.genre": "p", // Browse: the genre chip
  "phone.detail.episodes": "p", // a show's page: All episodes
  "phone.detail.playon": "p", // a title's page: Play on TV
  "phone.detail.share": "p", // a title's page: Share
  "phone.edit.avatar": "p", // Edit profile: an emoji of the avatar picker
  "phone.edit.color": "p", // Edit profile: a colour of the colour picker
  "phone.edit.removepw": "p", // Edit profile: Remove password
  "phone.episode.more": "p", // a show's episode card: its round corner button (the choices)
  "phone.home.remove": "p", // the x on a Continue Watching card
  "phone.menu.apps": "p", // the profile menu: Get the apps (/install)
  "phone.menu.calendar": "p", // the profile menu: Calendar
  "phone.menu.downloads": "p", // the profile menu: Downloads
  "phone.menu.party": "p", // the profile menu: Join a watch party
  "phone.menu.remote": "p", // the profile menu: Remote
  "phone.menu.report": "p", // the profile menu: Report a problem
  "phone.menu.settings": "p", // the profile menu: Settings
  "phone.menu.switch": "p", // the profile menu: Switch profile
  "phone.menu.whatsnew": "p", // the profile menu: What's new
  "phone.mylist.browse": "p", // an empty My List: Browse movies
  "phone.pair.approve": "p", // Sign in a TV: Yes — sign it in
  "phone.pair.cancel": "p", // Sign in a TV: Cancel (the code field)
  "phone.pair.continue": "p", // Sign in a TV: Continue (the code field)
  "phone.pair.done": "p", // Sign in a TV: Done / Back to Aurora
  "phone.pair.ignore": "p", // Sign in a TV: No, ignore it
  "phone.pair.retry": "p", // Sign in a TV: Try again (the server did not answer)
  "phone.pair.signin": "p", // Sign in a TV: Sign in to approve
  "phone.pair.type": "p", // Sign in a TV: Type a code (an expired one)
  "phone.peek.details": "p", // the long-press sheet: Details
  "phone.peek.recommend": "p", // the long-press sheet: Recommend
  "phone.player.fit": "p", // the player: Fit the picture / Fill the screen
  "phone.player.lock": "p", // the player: Lock the controls
  "phone.player.pip": "p", // the player: Picture in picture
  "phone.player.playontv": "p", // [play-on-tv] the player: Play on TV
  "phone.player.rotate": "p", // the player: Portrait / Landscape
  "phone.player.unlock": "p", // the player: Unlock the controls
  "phone.remote.device": "p", // the remote: which TV
  "phone.remote.pair": "p", // Your TVs: Sign in a TV
  "phone.request.leave": "p", // Request access: Cancel / Back to sign in
  "phone.request.send": "p", // Request access: Send my request
  "phone.save.film": "p", // a film's page: save on this phone
  "phone.settings.editprofile": "p", // Settings: Edit profile & password
  "phone.settings.pair": "p", // Settings: Sign in a TV
  "phone.settings.photo": "p", // Settings: Upload a photo / Change photo
  "phone.settings.photoremove": "p", // Settings: Remove photo
  "phone.settings.remote": "p", // Settings: Your TVs
  "phone.settings.whatsnew": "p", // Settings: What's new
  "phone.settings.saved": "p", // Settings: On this phone
  "phone.settings.saveto": "p", // Saved on this phone: Save to (this phone / SD card)
  "phone.settings.switch": "p", // Settings: Switch profile / Sign out
  "phone.settings.wrapped": "p", // Settings: Your Aurora Wrapped
  "phone.taste.retry": "p", // Swipe your taste / Edit list: Try again (titles did not load)
  "phone.update.allow": "p", // the update: Allow in Settings (install unknown apps)
  "phone.update.done": "p", // the update: Got it (what's new, after the update)
  "phone.whatsnew.apps": "p", // What's new: every app and its changes (/install/changes)
  "phone.whatsnew.older": "p", // What's new: Show older
  "phone.whatsnew.retry": "p", // What's new: Try again
  "phone.wrapped.browse": "p", // Wrapped: Back to browsing / Find something to watch
  "phone.wrapped.retry": "p", // Wrapped: Try again (stats did not load)
  // ---- the sign-in round (auth-round, 2026-10-31): sign in / request access / reset / new password ----
  "phone.auth.device.back": "p",
  "phone.auth.device.retry": "p",
  "phone.auth.forgot": "p",
  "phone.auth.google": "p",
  "phone.auth.google.signup": "p",
  "phone.auth.reveal": "p",
  "phone.auth.sent.done": "p",
  "phone.auth.tab.request": "p",
  "phone.auth.tab.signin": "p",
  "phone.auth.wall": "p",
  "phone.edit.forgotcurrent": "p",
  "phone.edit.signoutothers": "p",
  "phone.reset.admin": "p",
  "phone.reset.admin.send": "p",
  "phone.reset.back": "p",
  "phone.reset.code": "p",
  "phone.reset.code.send": "p",
  "phone.reset.email": "p",
  "phone.reset.email.done": "p",
  "phone.reset.email.send": "p",
  "phone.reset.google": "p",
  "phone.reset.other": "p",
  "phone.reset.restart": "p",
  "phone.reset.save": "p",
  "phone.reset.signoutothers": "p",
  "profile.forgot": "wt",
  "profile.forgotcurrent": "w",
  "reset.admin.code": "t",
  "reset.admin.waitback": "t",
  "reset.back": "t",
  "reset.code.send": "t",
  "reset.email.done": "t",
  "reset.email.send": "t",
  "reset.new.others": "t",
  "reset.new.restart": "t",
  "reset.new.save": "t",
  "reset.way": "t", // a way back in
  "signin.forgot": "wt",
  "signin.google.back": "t",
  "signin.google.retry": "t",
  "signin.reset.admin": "w",
  "signin.reset.code": "w",
  "signin.reset.email": "w",
  "signin.reset.google": "w",
  "signin.reveal": "t",
  "signin.sent.back": "t",
  "signin.tab.request": "wt",
  "signin.tab.signin": "wt",
};
