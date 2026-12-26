// The control ids (docs/analytics.md): id -> which apps tag it ("w" the site, "t" the TV app).
// test/tel-contract.test.js reads the sources and fails when this list and the tags
// (`data-ui="…"` / `uiHit("…")` on the site, `uiId="…"` on the TV) disagree.
"use strict";
module.exports = {
  // actions
  "actions.pick": "tp",
  // browse
  "browse.filter.clear": "wp",
  "browse.genre.pick": "wtp", // a word over Movies and Shows
  "browse.here": "wtp", // only what is on this server
  "browse.option.pick": "wtp",
  "browse.retry": "wtp",
  "browse.sort.open": "wtp",
  "browse.surprise": "t",
  "browse.unwatched": "wtp",
  // children mode (the account's own switch: public/js/childmode.js, tv-native src/childMode.ts + its sheets — docs/children-mode.md)
  "child.age": "wtp", // an age chip (Who is watching?)
  "child.forgot": "wtp", // Forgot the passcode? / Turn off with the password
  "child.google": "w", // Forgot: Use Google
  "child.off": "wtp", // Leave Children mode
  "child.on": "wtp", // Turn on
  "child.open": "wtp", // the line that opens it (menu, More, Settings)
  // choose (Help me choose)
  "choose.again": "wtp", // Help me choose: Not this
  "choose.back": "wtp", // the one before it
  "choose.kind": "wtp", // anything, a film, a show
  "choose.more": "wtp",
  "choose.open": "wtp",
  "choose.play": "wtp",
  "choose.retry": "wp",
  "choose.together": "wtp", // Choose together
  // calendar (the Calendar screen: public/js/screens/calendar.js, tv-native screens/Calendar.tsx, phone/screens/Calendar.tsx)
  "calendar.day": "wtp", // a day of the month grid
  "calendar.month": "wtp", // the previous / next month arrows
  "calendar.open": "wtp",
  "calendar.play": "wtp",
  "calendar.retry": "wp",
  "calendar.today": "wtp", // back to today
  // card
  "card.open": "wtp",
  "card.more": "wp", // the dots under a wide card
  "card.quicklist": "w", // a mouse on a poster: on or off My List
  "menu.details": "wtp", // the menu of a card (hold OK)
  "menu.dismiss": "wtp", // Not for me
  "menu.mylist": "wtp",
  "menu.play": "wtp",
  "menu.playontv": "wp",
  "menu.recommend": "wtp",
  "menu.mute": "wtp", // on a recommendation: "No more from Dana"
  "menu.remove": "wtp",
  "menu.watched": "wtp",
  "mylist.browse": "wp", // an empty list: Find something
  // detail
  "detail.download.cancel": "wtp",
  "detail.download.device": "w",
  "detail.episode.download": "wp",
  "detail.episode.offline": "wp",
  "detail.episode.wish": "wp", // offline wish: an episode on its way, saved to this phone when it lands
  "detail.episode.play": "wtp",
  "detail.episode.replace": "wtp",
  "detail.episode.watched": "wtp",
  "detail.franchise": "wtp", // "Part of … · 12 of 34 — Watch in order" (franchise order)
  "detail.hh.dismiss": "wtp", // "Not for me" on a recommended title
  "detail.hh.undo": "t", // and back (elsewhere: on the toast)
  "detail.more": "wtp", // a title's More: the menu with the rest of its actions
  "detail.mylist": "wtp",
  "detail.offline": "wp",
  "detail.offline.choose": "wp", // a show's "Choose episodes" (offlineChoose.js / phone offline/ChooseSheet.tsx)
  "detail.offline.wish": "p", // offline wish: "This device too" beside a download on its way
  "detail.party": "wp", // Watch together (a title's More)
  "detail.play": "wtp",
  "detail.replace": "wtp",
  "detail.playontv": "wp", // [phone-remote]
  "detail.rate": "wtp", // How was it?: Loved it, It was good, Not for me
  "detail.recommend": "wtp",
  "detail.restart": "wtp",
  "detail.retry": "w", // a title that did not open: Try again
  "detail.rollagain": "w",
  "detail.save": "w",
  "detail.season.open": "wtp",
  "detail.season.pick": "wtp",
  "detail.season.watched": "wtp",
  "detail.source.download": "wtp",
  "detail.source.pick": "tp",
  "detail.source.play": "wtp",
  "detail.sources": "wtp",
  "detail.sources.fold": "wtp",
  "detail.sources.more": "w",
  "detail.sources.retry": "p",
  "detail.synopsis.more": "p",
  "detail.trailer": "wtp",
  "detail.trailer.close": "w",
  "detail.trailer.pick": "w",
  "detail.watched": "wtp",
  "detail.xray": "wtp",
  // downloadpicker
  "downloadpicker.confirm": "w",
  // downloads
  "downloads.another": "tp",
  "downloads.all": "wtp", // the rest of a long list
  "settings.apps": "wp",
  "settings.back": "w",
  "downloads.cancel": "wtp",
  "downloads.offline.wish": "wp", // a download on its way: "This device too"
  "downloads.open": "wtp",
  "downloads.play": "wp",
  "downloads.remove": "wtp",
  "downloads.retry": "wtp",
  "downloads.row": "t",
  // franchise (the franchise page, #/franchise/:id)
  "franchise.entry": "t",
  "franchise.order": "wtp",
  "franchise.next.more": "wp", // the next part, large
  "franchise.next.mylist": "wp",
  "franchise.next.open": "wp",
  "franchise.next.play": "wp",
  "franchise.retry": "wp",
  "franchise.play": "t",
  "franchise.save": "t",
  // home
  "home.hero.another": "wtp", // the menu of the title on top: Suggest another
  "home.hero.details": "wtp",
  "home.hero.dismiss": "wtp", // and Not for me
  "home.hero.more": "wtp", // the menu of the title on top
  "home.hero.mylist": "wtp",
  "home.hero.party": "t",
  "home.hero.play": "wtp",
  "home.hero.sound": "wt", // the sound of a suggestion's trailer
  "home.hero.undo": "t", // takes back its Not for me (elsewhere: on the toast)
  "home.party": "wp", // somebody is watching together: Join
  "home.choose": "wp", // Help me choose, at the end of Home
  "home.together": "w", // Choose together, beside it
  "home.retry": "wp",
  "home.hh.all": "wtp", // "Show all recommended"
  "home.wrapped": "wtp", // the Wrapped season shortcut on Home: gone at 2027-01-01 Israel time (public/js/wrappedPromo.js, tv-native src/wrappedSeason.ts)
  "home.wrapped.hide": "wp",
  "home.switchprofile": "t",
  // mylist
  "mylist.calendar": "wtp", // Coming up: the calendar
  "mylist.edit": "wp", // a phone: choose several
  "mylist.remove": "wp",
  "mylist.retry": "wp",
  "mylist.watched": "wp", // the fold of finished ones
  "person.close": "w", // somebody from a film (public/js/personSheet.js)
  "person.retry": "wp",
  "person.search": "wp",
  "person.story": "w",
  // nav
  "nav.ai": "t",
  "nav.back": "w", // a tablet's Home Screen app, which has no Back of its own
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
  // offline ("Choose episodes": public/js/offlineChoose.js and the phone's ChooseSheet.tsx)
  "offline.choose.all": "wp", // Select all (the season shown)
  "offline.choose.pick": "wp", // an episode ticked / unticked
  "offline.choose.save": "wp", // "Save N episodes"
  "offline.choose.season": "wp", // the season switch inside the sheet
  // party
  "party.join": "tp",
  // pick
  // player
  "player.airplay": "w",
  "player.audio.dialogue": "wtp",
  "player.audio.night": "wtp",
  "player.audio.normal": "wtp",
  "player.audio.pick": "wtp",
  "player.back": "wtp",
  "player.end.like": "wtp", // the end of a film or a season: one like it,
  "player.end.rate": "wtp", // "How was it?",
  "player.end.tell": "wtp", // and who would like it
  "player.episodes.open": "wtp",
  "player.episodes.pick": "wtp",
  "player.episodes.season": "wtp",
  "player.fullscreen": "w",
  "player.getagain": "tp", // its file has gone: "Get it again"
  "player.mute": "w",
  "player.next": "wtp",
  "party.ask.close": "w", // the people one asks in to watch together (public/js/recommend.js askTogether)
  "party.ask.link": "wp", // start with nobody asked: a link
  "party.ask.person": "wtp", // the people one asks in to watch together
  "party.ask.send": "wp",
  "player.offline": "w", // the settings menu's "Save to this device" row
  "player.party": "wtp",
  "player.party.ask": "wtp", // Ask somebody in
  "player.party.end": "wtp",
  "player.party.handover": "wtp",
  "player.party.react": "wtp",
  "player.party.share": "wp", // (the phone build only: PHONE in the shared Player.tsx)
  "player.party.start": "wtp",
  "player.party.tapjoin": "w",
  "player.pip": "wp",
  "player.playpause": "wp",
  "player.playontv": "w", // [phone-remote]
  "player.quality.pick": "wtp",
  "player.replace": "wtp",
  "player.report": "wtp",
  "player.retry": "wtp",
  "player.scrub": "wt",
  "player.seek.back": "wp",
  "player.seek.fwd": "wp",
  "player.settings.open": "wtp",
  "player.skipintro": "wtp",
  "player.skipintro.always": "wtp",
  "player.skipintro.undo": "wtp",
  "player.sleep.off": "tp",
  "player.sleep.pick": "tp",
  "player.slowstart.lower": "tp",
  "player.slowstart.wait": "tp",
  "player.speed.pick": "wtp",
  "player.stall.lower": "tp",
  "player.stall.retry": "tp",
  "player.startover": "wtp",
  "player.stillwatching.done": "wtp",
  "player.stillwatching.keep": "wtp",
  "player.subtitles.another": "wtp", // "Another version": the next one in that language
  "player.subtitles.nudge": "wtp",
  "player.subtitles.open": "wtp",
  "player.subtitles.others": "wtp",
  "player.subtitles.pick": "wtp",
  "player.subtitles.resync": "wtp",
  "player.subtitles.style": "wtp",
  "player.subtitles.timing": "wtp",
  "player.subtitles.undo": "wtp",
  "player.undoseek": "wtp",
  "player.franchise.dismiss": "wtp", // the end card's next film in a franchise
  "player.franchise.open": "wtp", // …when it is a show: Open / Choose episode
  "player.franchise.play": "wtp",
  "player.upnext.dismiss": "wtp",
  "player.upnext.play": "wtp",
  "player.versions": "wtp", // Versions: the title's page, at its versions
  "player.wrong": "wtp",
  "player.xray": "wtp",
  // profile
  "profile.add": "wp",
  "profile.pick": "wtp",
  "profile.pin.submit": "tp",
  "profile.save": "wp",
  "profile.unlock": "wtp",
  // household (the "Show all recommended" page)
  "household.tab": "wtp",
  "household.retry": "wp",
  // remote (the phone as a remote, #/remote) [phone-remote]; "p": the phone app's remote is the same screen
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
  "recommend.close": "w",
  "recommend.app": "p", // Send with another app
  "recommend.clear": "p",
  "recommend.link": "wp", // Copy link
  "recommend.person": "wtp",
  "recommend.send": "wtp",
  // report
  "report.peek": "t", // "See what will be sent"
  "report.send": "wtp",
  // replace ("Problem with this copy? → Get another version")
  "replace.cancel": "wtp",
  "replace.other": "wp", // the last try ended: Something else is wrong
  // "Other": a few words first, then the question
  "replace.other.send": "wtp", // No — just send it (a report, nothing downloads)
  "replace.pick": "wp",
  "replace.reason": "wtp",
  // row
  "row.arrow": "w",
  // saved
  "saved.play": "wp",
  "saved.open": "w", // Downloads: a poster opens the title's page
  "saved.remove": "wp",
  "saved.rest.open": "wp", // a title page with no connection: "On this device"
  "saved.rest.play": "p", // a title page with no connection: play the copy on this device
  "saved.rest.retry": "wp", // a title page with no connection: "Try again"
  "saved.smartnext": "p", // the "Keep the next episode ready" switch
  // search
  "search.clear": "wp",
  "search.best.more": "wtp", // the title that was meant, large
  "search.best.mylist": "wtp",
  "search.best.open": "wp",
  "search.best.play": "wtp",
  "search.choose": "wtp",
  "search.together": "w", // Choose together, beside it
  "search.example": "wtp", // a sentence to try
  "search.person.open": "wtp",
  "search.recent.forget": "wtp",
  "search.recent.pick": "wtp",
  "search.retry": "wtp",
  "search.voice": "wtp",
  "search.voice.lang": "wtp",
  // settings
  "download.again": "wp",
  "download.line": "w",
  "download.mobile": "wp", // "Use mobile data this time"
  "download.pause": "wp",
  "download.play": "w",
  "download.remove": "w",
  "download.size": "wp", // the size, asked once for ever
  "download.sound": "wp", // the language of its sound
  "download.stop": "wp",
  "download.unwish": "wp", // not wanted any more, before it was there
  "downloads.clearwatched": "wp",
  "downloads.file": "w",
  "downloads.find": "wp", // an empty page: Find something
  "downloads.more": "wp", // the "…" of one on its way
  "downloads.save": "wp", // what came: onto this device
  "downloads.trip": "wp", // "Fill up for a trip"
  "downloads.trip.go": "wp", // a length was chosen
  "report.answer": "wp",
  "saved.episodes": "p", // a show on this device: its episodes
  "settings.autoplay": "tp",
  "settings.av.fps": "tp", // Match frame rate (the site shows it under "On the TV" with settings.toggle)
  "settings.av.surround": "tp", // Surround sound
  "settings.delete": "wp",
  "settings.devices.all": "wp",
  "settings.devname": "w",
  "settings.dlsize": "wp",
  "settings.downloads": "t",
  "settings.email": "wp",
  "settings.email.save": "p",
  "settings.face": "wtp", // Name and face; the TV: Your face
  "settings.face.mood": "wtp", // a word over the faces: All, Happy, Chill
  "settings.face.photo": "p",
  "settings.face.save": "wtp",
  "settings.google": "wp",
  "settings.group": "wtp", // a group in the list at the left
  "settings.history": "wtp", // What you've watched
  "settings.history.clear": "wtp",
  "settings.history.more": "w",
  "settings.history.open": "wtp",
  "settings.history.remove": "wtp",
  "settings.internet": "w",
  "settings.keepnext": "w",
  "settings.next": "w",
  "settings.notify": "w",
  "settings.pair": "w",
  "settings.hh.sent": "wtp", // What you recommended, and what came of it
  "settings.hh.mute": "wtp", // Recommendations: Mute / Muted
  "settings.hh.toggle": "tp", // Recommendations from the household (the site's is settings.toggle)
  "settings.link": "wp",
  "settings.party": "tp",
  "settings.password": "wp",
  "settings.recommend": "w",
  "settings.ready": "tp", // Tell me when it's ready (the person's; the site's is settings.toggle)
  "settings.report": "t",
  "settings.signout": "t",
  "settings.signout.all": "wp",
  "settings.signout.one": "wp",
  "settings.skipintros": "wtp",
  "settings.smartnext": "wtp", // Have the next episode ready
  "settings.sound": "wtp", // How a film sounds
  "settings.sublang": "w",
  "settings.sublook": "w",
  "settings.subs": "w",
  "settings.target": "w",
  "settings.taste": "wtp",
  "settings.tidy": "wtp", // Tidy up after me
  "settings.trailers": "wtp", // Trailers on Home
  "settings.tv": "w",
  "settings.tvauto": "wtp", // Automatic for this TV: the switches show only when it is off
  "settings.wrapped": "wtp", // Settings: Your year in Aurora
  "settings.subs.auto": "tp",
  "settings.subs.bg": "tp",
  "settings.subs.color": "tp",
  "settings.subs.lang": "tp",
  "settings.subs.pos": "tp",
  "settings.subs.size": "tp",
  "settings.subs.weight": "tp",
  "settings.tvname": "t", // [phone-remote]
  "settings.update": "tp",
  "settings.usagestats": "t",
  "settings.usage": "wp",
  "settings.wifi": "wp",
  "settings.whatsnew": "wt",
  // taste (the swipe picker, #/taste)
  // "What do we watch tonight?" (screens/group.js, TV and phone GroupPick.tsx)
  "group.join": "wtp",
  "group.option": "wtp",
  "group.deal": "wtp",
  "group.yes": "wtp",
  "group.maybe": "wtp",
  "group.no": "wtp",
  "group.undo": "wtp",
  "group.add": "wtp",
  "group.also": "t", // You also liked
  "group.more": "tp", // the lobby's More
  "group.extend": "wtp",
  "group.finish": "wtp",
  "group.play": "wtp",
  "group.next": "wtp",
  "group.again": "wtp",
  "group.leave": "wtp",
  "group.end": "wtp",
  "group.screen": "w", // a big screen: swipe here too / only show the code and the result
  "group.votehere": "wt", // the room's screen takes a seat of its own (the TV: vote with the remote)
  // "Let Aurora pick" (the AI reads everyone's taste and vibe)
  "group.ai": "wtp", // Let Aurora pick (lobby, result, no match) / Change the vibe
  "group.vibe": "wtp", // a vibe chip
  "group.vibe.done": "wtp", // That's my vibe
  "group.vibe.any": "wtp", // Anything is fine
  "group.vibe.change": "wtp", // Change my vibe (said already)
  "group.ask": "wtp", // Ask Aurora now (host) / Something else (the AI's picks)
  "group.swipe": "wtp", // Swipe instead
  "taste.done": "wtp",
  "taste.love": "wtp",
  "taste.more": "wtp",
  "taste.search": "wt", // Look for one
  "taste.unnope": "wp",
  // signin
  "signin.mode.google": "t",
  "signin.mode.qr": "t",
  "signin.submit": "tp",
  // state
  "state.action": "t",
  // story (the Aurora Play story frame: public/js/screens/wrapped.js;
  // on the TV the same three moves of screens/Wrapped.tsx: Right or OK, Play/Pause, Left)
  "story.close": "wp",
  "story.next": "wtp",
  "story.pause": "wtp",
  "story.prev": "wtp",
  // toast
  "toast.action": "p", // the button on a toast (Undo after a Remove)
  // update
  "update.install": "tp",
  "update.later": "tp",
  "update.restart": "t",
  "update.retry": "t",
  // whatsnew
  "whatsnew.go": "wtp",
  "whatsnew.earlier": "wtp",
  "you.downloads": "w",
  // wrapped (Aurora Wrapped, #/wrapped: public/js/screens/wrapped.js)
  "wrapped.all": "wp", // the story's finale: All the numbers
  "wrapped.done": "t", // the TV story's finale (and its empty page): Done
  "wrapped.replay": "wtp",
  "wrapped.retry": "tp",
  "wrapped.share": "wp", // Share / Save the picture (the summary card)
  "wrapped.story": "wp", // the page's Play the story
  // the bar over the dock while your TV plays
  "tvbar.open": "wp",
  "tvbar.playpause": "wp",
  // you (your page)
  "you.new": "wp",
  "you.report": "wp",
  "you.settings": "w",
  "you.signout": "wp",
  "you.switch": "wp",
  "door.back": "wp", // the arrow of a page of the door
  "signin.keep": "w", // Keep me signed in on this device
  // phone — the Android phone app's own controls (tv-native/src/phone)
  "phone.pair.approve": "p", // Sign in a TV: Yes — sign it in
  "phone.pair.continue": "p", // Sign in a TV: Continue (the code field)
  "phone.pair.done": "p", // Sign in a TV: Done / Back to Aurora
  "phone.pair.ignore": "p", // Sign in a TV: No, ignore it
  "phone.pair.retry": "p", // Sign in a TV: Try again (the server did not answer)
  "phone.pair.signin": "p", // Sign in a TV: Sign in to approve
  "phone.pair.type": "p", // Sign in a TV: Type a code (an expired one)
  "phone.player.lock": "p", // the player: Lock the controls
  "phone.player.playontv": "p", // [play-on-tv] the player: Play on TV
  "phone.player.rotate": "p", // the player: Portrait / Landscape
  "phone.player.unlock": "p", // the player: Unlock the controls
  "phone.remote.device": "p", // the remote: which TV
  "phone.remote.pair": "p", // Your TVs: Sign in a TV
  "phone.request.send": "p", // Request access: Send my request
  "phone.settings.pair": "p", // Settings: Sign in a TV
  "phone.settings.remote": "p", // Settings: Your TVs
  "phone.settings.saved": "p", // Settings: On this phone
  "phone.settings.saveto": "p", // Saved on this phone: Save to (this phone / SD card)
  "phone.update.allow": "p", // the update: Allow in Settings (install unknown apps)
  "phone.update.done": "p", // the update: Got it (what's new, after the update)
  // ---- signing in: sign in / request access / reset / new password ----
  "phone.auth.google": "p",
  "phone.auth.google.signup": "p",
  "phone.auth.sent.done": "p",
  "phone.reset.admin": "p",
  "phone.reset.admin.send": "p",
  "phone.reset.code.send": "p",
  "phone.reset.email.done": "p",
  "phone.reset.email.send": "p",
  "phone.reset.google": "p",
  "phone.reset.restart": "p",
  "phone.reset.save": "p",
  "phone.reset.signoutothers": "p",
  "profile.forgot": "wtp",
  "profile.forgotcurrent": "wp",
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
  "signin.forgot": "wtp",
  "signin.google.back": "t",
  "signin.google.retry": "t",
  "signin.reset.admin": "w",
  "signin.reset.code": "wp",
  "signin.reset.email": "w",
  "signin.reset.google": "w",
  "signin.reveal": "tp",
  "signin.sent.back": "t",
  "signin.tab.request": "wtp",
  "signin.tab.signin": "wtp",
};
