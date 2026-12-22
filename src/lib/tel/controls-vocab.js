// The control ids (docs/analytics.md): id -> which apps tag it ("w" the site, "t" the TV app).
// test/tel-contract.test.js reads the sources and fails when this list and the tags
// (`data-ui="…"` / `uiHit("…")` on the site, `uiId="…"` on the TV) disagree.
"use strict";
module.exports = {
  // actions
  "actions.pick": "tp",
  // browse
  "browse.category.pick": "p",
  "browse.filter.clear": "wp",
  "browse.option.pick": "wt",
  "browse.genre.pick": "wt", // a word over Movies and Shows
  "browse.here": "wt", // only what is on this server
  "browse.retry": "wtp",
  "browse.sort.open": "wt",
  "browse.surprise": "tp",
  "browse.unwatched": "wtp",
  // children mode (the account's own switch: public/js/childmode.js, tv-native src/childMode.ts + its sheets — docs/children-mode.md)
  "child.age": "wtp", // an age chip (Who is watching?)
  "child.forgot": "wtp", // Forgot the passcode? / Turn off with the password
  "child.google": "w", // Forgot: Use Google
  "child.off": "wtp", // Leave Children mode
  "child.on": "wtp", // Turn on
  "child.open": "wtp", // the line that opens it (menu, More, Settings)
  // calendar (the Calendar screen: public/js/screens/calendar.js, tv-native screens/Calendar.tsx, phone/screens/Calendar.tsx)
  "calendar.day": "wtp", // a day of the month grid
  "calendar.month": "wtp", // the previous / next month arrows
  "calendar.next": "p", // the Next up line
  "calendar.open": "wtp",
  "calendar.play": "wtp",
  "calendar.retry": "wp",
  "calendar.save": "p",
  "calendar.tab": "p",
  "calendar.today": "wtp", // back to today
  "calendar.view": "p", // the Month / List switch
  // card
  "card.open": "wtp",
  "card.more": "wp", // the dots under a wide card
  "card.quicklist": "w", // a mouse on a poster: on or off My List
  "choose.again": "wt", // Help me choose: Not this
  "choose.back": "wt", // the one before it
  "choose.kind": "wt", // anything, a film, a show
  "choose.more": "wt",
  "choose.open": "wt",
  "choose.play": "wt",
  "choose.retry": "w",
  "choose.together": "wt", // Choose with others
  "menu.details": "wtp", // the menu of a card (its dots, a hold, a right-click)
  "menu.dismiss": "wtp", // Not for me
  "menu.mylist": "wtp",
  "menu.play": "wtp",
  "menu.playontv": "wp",
  "menu.recommend": "wtp",
  "menu.mute": "wp", // on a recommendation: "No more from Dana"
  "menu.remove": "wtp",
  "menu.watched": "wtp",
  "mylist.browse": "w", // an empty list: Find something
  "mylist.calendar": "wt", // Coming up: the calendar
  "mylist.edit": "w", // a phone: choose several
  "mylist.remove": "w",
  "mylist.retry": "w",
  "mylist.watched": "w", // the fold of finished ones
  "person.close": "w", // somebody from a film (public/js/personSheet.js)
  "person.retry": "w",
  "person.search": "w",
  "person.story": "w",
  // detail
  "detail.download.cancel": "wtp",
  "detail.download.device": "w",
  "detail.episode.download": "w",
  "detail.episode.offline": "wp",
  "detail.episode.wish": "wp", // offline wish: an episode on its way, saved to this phone when it lands
  "detail.episode.play": "wtp",
  "detail.episode.replace": "wt",
  "detail.episode.watched": "wt",
  "detail.follow": "wtp",
  "detail.franchise": "wtp", // "Part of … · 12 of 34 — Watch in order" (franchise order, 2026-11-09)
  "detail.hh.dismiss": "wtp", // "Not for me" on a recommended title
  "detail.more": "wt", // a title's More (•••) on a wide screen: the menu with the rest of its actions
  "detail.mylist": "wtp",
  "detail.offline": "w",
  "detail.offline.choose": "wp", // a show's "Choose episodes" (offlineChoose.js / phone offline/ChooseSheet.tsx)
  "detail.offline.wish": "p", // offline wish: "This device too" beside a download on its way
  "detail.party": "w", // Watch together (a title's More)
  "detail.play": "wtp",
  "detail.replace": "wtp",
  "detail.playontv": "w", // [phone-remote]
  "detail.rate": "wt", // Rate: Loved it, It was good, Not for me
  "detail.recommend": "wtp",
  "detail.restart": "wtp",
  "detail.retry": "w", // a title that did not open: Try again
  "detail.rollagain": "w",
  "detail.save": "w",
  "detail.season.open": "wt",
  "detail.season.pick": "wtp",
  "detail.season.watched": "wtp",
  "detail.source.download": "wtp",
  "detail.source.pick": "t",
  "detail.source.play": "wtp",
  "detail.sources": "wtp",
  "detail.sources.fold": "wt",
  "detail.sources.more": "w",
  "detail.trailer": "wtp",
  "detail.trailer.close": "w",
  "detail.trailer.pick": "w",
  "detail.watched": "wtp",
  "detail.xray": "wtp",
  // downloadpicker
  "downloadpicker.confirm": "w",
  // downloads
  "downloads.another": "t",
  "downloads.cancel": "wt",
  "downloads.offline.save": "p", // a ready download saved to this device
  "downloads.offline.wish": "wp", // a download on its way: "This device too"
  "downloads.open": "wt",
  "downloads.play": "w",
  "downloads.remove": "wt",
  "downloads.retry": "wt",
  "downloads.row": "tp",
  // franchise (the franchise page, #/franchise/:id)
  "franchise.entry": "tp",
  "franchise.order": "wtp",
  "franchise.next.more": "w", // the next part, large
  "franchise.next.mylist": "w",
  "franchise.next.open": "w",
  "franchise.next.play": "w",
  "franchise.retry": "w",
  "franchise.play": "tp",
  "franchise.save": "tp",
  // home
  "home.hero.details": "wtp",
  "home.hero.party": "t",
  "home.hero.play": "wtp",
  "home.hero.more": "wtp", // the menu of the title on top
  "home.party": "wp", // Also watching
  "home.choose": "wp", // Help me choose, at the end of Home
  "home.retry": "wp",
  "home.hh.all": "wtp", // "Show all recommended"
  "home.wrapped": "wtp", // the Wrapped season shortcut on Home: gone at 2027-01-01 Israel time (public/js/wrappedPromo.js, tv-native src/wrappedSeason.ts)
  "home.wrapped.hide": "wp",
  "home.switchprofile": "t",
  // mylist
  "mylist.filter": "p",
  // nav
  "nav.ai": "t",
  "nav.calendar": "tp", // the Calendar: the website's nav, the TV's rail (phones: More)
  "nav.downloads": "wp",
  "nav.home": "wtp",
  "nav.movies": "wtp",
  "nav.mylist": "wtp",
  "nav.profile": "wt",
  "nav.search": "wtp",
  "nav.settings": "t",
  "nav.shows": "wtp",
  "nav.you": "wp", // your face in the bar
  // newpassword
  "newpassword.signout": "tp",
  "newpassword.submit": "tp",
  // offline (the size sheet "Save to this device — which size?": tv-native/src/phone/offline/SizeSheet.tsx;
  // "Choose episodes": public/js/offlineChoose.js and the phone's ChooseSheet.tsx)
  "offline.choose.all": "wp", // Select all (the season shown)
  "offline.choose.cancel": "p", // Not now
  "offline.choose.clear": "p", // Clear (the season shown)
  "offline.choose.pick": "wp", // an episode ticked / unticked
  "offline.choose.save": "wp", // "Save N episodes"
  "offline.choose.season": "wp", // the season switch inside the sheet
  "offline.choose.size": "p", // the size, once for all of them
  "offline.always": "p", // "Always use the size I pick"
  "offline.notnow": "p",
  "offline.scope.pick": "p", // a wish: "And every new episode of season N" / "…of this show"
  "offline.size.pick": "p", // a size row (Original, 1080p, 720p, 480p)
  "offline.sound.pick": "p", // a sound chip (one copy, one sound)
  // party
  "party.join": "tp",
  // peek

  // [phone-remote]

  // pick
  "pick.another": "p",
  "pick.example": "p",
  "pick.go": "p",
  "pick.open": "p",
  "pick.option": "p",
  // player
  "player.airplay": "w",
  "player.audio.dialogue": "wtp",
  "player.audio.night": "wtp",
  "player.audio.normal": "wt",
  "player.audio.pick": "wtp",
  "player.autoplay": "p",
  "player.back": "wtp",
  "player.end.like": "wt", // the end of a film or a season: one like it,
  "player.end.rate": "wt", // "How was it?",
  "player.end.tell": "wt", // and who would like it
  "player.episodes.open": "wt",
  "player.episodes.pick": "wt",
  "player.episodes.season": "wt",
  "player.fullscreen": "w",
  "player.mute": "w",
  "player.next": "wtp",
  "party.ask.close": "w", // the people one asks in to watch together (public/js/recommend.js askTogether)
  "party.ask.link": "w", // start with nobody asked: a link
  "party.ask.person": "wt", // the people one asks in to watch together
  "party.ask.send": "w",
  "player.party": "wtp",
  "player.party.ask": "wt", // Ask somebody in
  "player.party.end": "wtp",
  "player.party.handover": "wtp",
  "player.party.react": "wtp",
  "player.party.share": "wp", // (the phone build only: PHONE in the shared Player.tsx)
  "player.party.start": "wtp",
  "player.party.tapjoin": "w",
  "player.pip": "w",
  "player.playpause": "wp",
  "player.playontv": "w", // [phone-remote]
  "player.quality.pick": "wt",
  "player.offline": "w", // the gear's "Download": onto this device
  "player.replace": "wtp",
  "player.report": "wtp",
  "player.retry": "wtp",
  "player.scrub": "wt",
  "player.seek.back": "wp",
  "player.seek.fwd": "wp",
  "player.settings.open": "wtp",
  "player.skipintro": "wtp",
  "player.skipintro.always": "wt",
  "player.skipintro.undo": "wtp",
  "player.sleep.off": "tp",
  "player.sleep.pick": "t",
  "player.slowstart.lower": "tp",
  "player.slowstart.wait": "tp",
  "player.speed.open": "p",
  "player.speed.pick": "wtp",
  "player.stall.lower": "tp",
  "player.stall.retry": "tp",
  "player.startover": "wtp",
  "player.stillwatching.done": "wtp",
  "player.stillwatching.keep": "wtp",
  "player.subtitles.another": "wt", // "Not in time?": the next one in that language
  "player.subtitles.nudge": "wt",
  "player.subtitles.open": "wtp",
  "player.subtitles.others": "wt",
  "player.subtitles.pick": "wtp",
  "player.subtitles.resync": "wtp",
  "player.subtitles.style": "wtp",
  "player.subtitles.timing": "wt",
  "player.subtitles.undo": "wtp",
  "player.undoseek": "wtp",
  "player.franchise.dismiss": "wtp", // the end card's next film in a franchise
  "player.franchise.open": "wtp", // …when it is a show: Open / Choose episode
  "player.franchise.play": "wtp",
  "player.franchise.save": "p",
  "player.upnext.dismiss": "wtp",
  "player.upnext.play": "wtp",
  "player.versions": "wt", // Other versions: the title's page, at its versions
  "player.wrong": "wt",
  "player.xray": "wtp",
  // profile
  "profile.add": "wp",
  "profile.pick": "wtp",
  "profile.pin.submit": "tp",
  "profile.save": "wp",
  "profile.unlock": "wtp",
  // household (the "Show all recommended" page)
  "household.tab": "wt",
  "household.retry": "w",
  // rating
  "rating.star": "p",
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
  "remote.padmode": "p",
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
  "recommend.link": "w", // Copy link
  "recommend.person": "wt",
  "recommend.send": "wtp",
  // report
  "report.peek": "tp", // "See what will be sent"
  "report.send": "wtp",
  // replace ("Problem with this copy? → Get another version")
  "replace.cancel": "wtp",
  "replace.cancel.ask": "p", // Cancel on "on its way": the next sheet asks (the site asks with its shared confirm sheet)
  "replace.early": "p", // "Download it anyway" on a pre-release copy (the site asks with its shared confirm sheet)
  "replace.next": "p", // the last try ended: Pick another version
  "replace.other": "wp", // the last try ended: Something else is wrong
  // "Other": a few words first, then the question (Jesse's report, 2026-11-08)
  "replace.other.another": "p", // Yes — pick another version
  "replace.other.next": "p", // the words are in: Next
  "replace.other.send": "wtp", // No — just send it (a report, nothing downloads)
  "replace.other.voice": "p", // Say it: the microphone
  "replace.pick": "wp",
  "replace.reason": "wtp",
  // row
  "row.arrow": "w",
  // saved
  "saved.clear.watched": "p", // On this device: "Remove watched" (Undo on the line that follows)
  "saved.job.cancel": "p", // a save on its way: Cancel (what it had goes)
  "saved.job.dismiss": "p", // a save that didn't make it: Dismiss
  "saved.job.pause": "p", // a save on its way: Pause (what is saved stays)
  "saved.job.resume": "p", // a paused save: Resume (carries on from where it was)
  "saved.job.retry": "p", // a save that didn't make it: Retry
  "saved.next.save": "p", // under a show: "Choose episodes"
  "saved.play": "wp",
  "saved.play.next": "p", // a show's card: play the episode that is next
  "saved.remove": "wp",
  "saved.remove.show": "p", // a show's card: all its episodes off this device
  "saved.rest.open": "wp", // a title page with no connection: "On this device"
  "saved.rest.play": "wp", // a title page with no connection: play the copy on this device
  "saved.rest.retry": "wp", // a title page with no connection: "Try again"
  "saved.smartnext": "p", // the "Keep the next episode ready" switch
  "saved.wish.cancel": "p",
  "saved.wish.dismiss": "p",
  // search
  "search.clear": "wp",
  "search.best.more": "wt", // the title that was meant, large
  "search.best.mylist": "wt",
  "search.best.open": "w",
  "search.best.play": "wt",
  "search.choose": "wt",
  "search.example": "wt", // a sentence to try
  "search.person.open": "wt",
  "search.recent.forget": "wt",
  "search.recent.pick": "wtp",
  "search.retry": "wtp",
  "search.suggestion.pick": "p",
  "search.voice": "wtp",
  "search.voice.lang": "wtp",
  // settings
  "download.again": "w",
  "download.line": "w",
  "download.mobile": "w",
  "download.pause": "w",
  "download.play": "w",
  "download.remove": "w",
  "download.size": "w",
  "download.sound": "w",
  "download.stop": "w",
  "download.unwish": "w",
  "downloads.clearwatched": "w",
  "downloads.file": "w",
  "downloads.find": "w",
  "downloads.more": "w",
  "downloads.save": "w",
  "downloads.trip": "w",
  "downloads.trip.go": "w",
  "report.answer": "w",
  "saved.episodes": "w",
  "downloads.all": "wt", // the rest of a long list
  "settings.apps": "w",
  "settings.back": "w",
  "settings.delete": "w",
  "settings.devices.all": "w",
  "settings.devname": "w",
  "settings.dlsize": "w",
  "settings.email": "w",
  "settings.face": "w",
  "settings.face.save": "w",
  "settings.google": "w",
  "settings.group": "wt", // a group in the list at the left
  "settings.history": "wt", // What you've watched
  "settings.history.clear": "wt",
  "settings.history.more": "w",
  "settings.history.open": "wt",
  "settings.history.remove": "wt",
  "settings.internet": "w",
  "settings.keepnext": "w",
  "settings.next": "w",
  "settings.notify": "w",
  "settings.pair": "w",
  "settings.password": "w",
  "settings.recommend": "w",
  "settings.signout.all": "w",
  "settings.signout.one": "w",
  "settings.skipintros": "wt",
  "settings.smartnext": "wt", // Have the next episode ready
  "settings.sound": "wt", // How a film sounds
  "settings.sublang": "w",
  "settings.sublook": "w",
  "settings.subs": "w",
  "settings.target": "w",
  "settings.tidy": "wt", // Tidy up after me
  "settings.tv": "w",
  "settings.tvauto": "wt", // Automatic for this TV: the switches show only when it is off
  "settings.usage": "w",
  "settings.wifi": "w",
  "tvbar.open": "wp",
  "tvbar.playpause": "wp",
  "whatsnew.earlier": "wt",
  "you.downloads": "w",
  "you.new": "wp",
  "you.report": "w",
  "you.settings": "wp",
  "you.signout": "wp",
  "you.switch": "wp",
  "settings.autoplay": "tp",
  "settings.av.fps": "t", // Match frame rate (TV round 2026-10-19; the site shows it under "On the TV" with settings.toggle)
  "settings.av.surround": "t", // Surround sound
  "settings.downloads": "tp",
  "settings.genre": "p",
  "settings.hh.mute": "wtp", // Recommendations: Mute / Muted
  "settings.hh.sent": "p", // Recommendations: What you sent (the site's is settings.link)
  "settings.hh.toggle": "tp", // Recommendations from the household (the site's is settings.toggle)
  "settings.link": "w",
  "settings.party": "tp",
  "settings.ready": "tp", // Tell me when it's ready (the person's; the site's is settings.toggle)
  "settings.report": "tp",
  "settings.signout": "tp",
  "settings.taste": "wtp",
  "settings.wrapped": "t", // Settings: Your Aurora Wrapped (the phone has its own: phone.settings.wrapped)
  "settings.subs.auto": "tp",
  "settings.subs.bg": "t",
  "settings.subs.color": "t",
  "settings.subs.lang": "tp",
  "settings.subs.pos": "t",
  "settings.subs.size": "t",
  "settings.subs.weight": "t",
  "settings.tvname": "t", // [phone-remote]
  "settings.update": "tp",
  "settings.usagestats": "tp",
  "settings.whatsnew": "t",
  // taste (the swipe picker, #/taste)
  // "What do we watch tonight?" (screens/group.js, TV and phone GroupPick.tsx)
  "group.open": "p",
  "group.start": "p",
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
  "group.howto": "p",
  "group.tutorial.next": "p",
  "group.tutorial.skip": "p",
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
  "taste.back": "p",
  "taste.done": "wtp",
  "taste.edit": "p",
  "taste.love": "wtp",
  "taste.more": "wtp",
  "taste.nope": "p",
  "taste.search": "wt", // the search on "Tap a few you loved"
  "taste.skip": "p",
  "taste.swipe": "p",
  "taste.undo": "p",
  "taste.unnope": "wp",
  // signin
  "door.back": "w", // the arrow of a page of the door (public/js/door.js)
  "signin.keep": "w", // Keep me signed in on this device
  "signin.mode.google": "t",
  "signin.mode.qr": "tp",
  "signin.mode.typed": "p",
  "signin.submit": "tp",
  // state
  "state.action": "t",
  // story (Wrapped's show: public/js/screens/wrapped.js, tv-native src/phone/play/WrappedStory.tsx;
  // on the TV the same three moves of screens/Wrapped.tsx: Right or OK, Play/Pause, Left)
  "story.close": "wp",
  "story.next": "wt",
  "story.pause": "wtp",
  "story.prev": "wt",
  "story.skip": "p", // Skip to the summary
  // toast
  "toast.action": "p", // the button on a toast (Undo after a Remove)
  // update
  "update.install": "tp",
  "update.later": "tp",
  "update.restart": "t",
  "update.retry": "t",
  // whatsnew
  "whatsnew.go": "wt",
  // wrapped (Aurora Wrapped, #/wrapped: public/js/screens/wrapped.js)
  "wrapped.all": "wp", // the story's finale: All the numbers
  "wrapped.done": "t", // the TV story's finale (and its empty page): Done
  "wrapped.replay": "wtp",
  "wrapped.retry": "t",
  "wrapped.share": "wp", // Share / Save the picture (the summary card)
  "wrapped.story": "wp", // the page's Play the story
  // phone — the Android phone app's own controls (tv-native/src/phone)
  "phone.browse.genre": "p", // Browse: the genre chip
  "phone.detail.episodes": "p", // a show's page: All episodes
  "phone.detail.playon": "p", // a title's page: Play on TV
  "phone.detail.share": "p", // a title's page: Share
  "phone.edit.avatar": "p", // Edit profile: an emoji of the avatar picker
  "phone.edit.color": "p", // Edit profile: a colour of the colour picker
  "phone.edit.removepw": "p", // Edit profile: Remove password
  "phone.episode.more": "p", // a show's episode card: its round corner button (the choices)
  "phone.mylist.browse": "p", // an empty My List: Browse movies
  "phone.pair.approve": "p", // Sign in a TV: Yes — sign it in
  "phone.pair.cancel": "p", // Sign in a TV: Cancel (the code field)
  "phone.pair.continue": "p", // Sign in a TV: Continue (the code field)
  "phone.pair.done": "p", // Sign in a TV: Done / Back to Aurora
  "phone.pair.ignore": "p", // Sign in a TV: No, ignore it
  "phone.pair.retry": "p", // Sign in a TV: Try again (the server did not answer)
  "phone.pair.signin": "p", // Sign in a TV: Sign in to approve
  "phone.pair.type": "p", // Sign in a TV: Type a code (an expired one)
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
