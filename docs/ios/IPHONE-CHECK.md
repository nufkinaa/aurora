# The website on an iPhone and an iPad: the check

Aurora 1.20.0 in real Safari on simulators. So far it was tested in Chrome dressed up as an iPhone, and in WebKit on Windows, never on iOS itself. This job finds out what is true. It is separate from the app and comes first.

## Setting up

- Server: `npm ci`, then `node scripts/ui-test-server.js` on the Mac. It makes its own small library (needs `ffmpeg`) and prints an address and an admin password that are good for this run only. Simulators reach it at `http://localhost:<port>`. Never a real server.
- Extra test movies, made with ffmpeg, at least 3 minutes long: H.264 + AAC in MP4; HEVC named `hev1` in MP4; HEVC 10 bit in MKV; H.264 in MKV with AC-3 5.1 and two sound tracks; one with Hebrew and English subtitles; an MP4 with its index at the end.
- Simulators, made for this and removed at the end: a small iPhone with iOS 17.5, a middle one with 26, a large one with 27, an iPad mini and a 13-inch iPad with 27. At most two at once. Leave other projects' simulators alone.
- Hands: XCUITest driving Safari (`XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")`), in a small project under `ios/SafariCheck`. Real taps, holds, swipes and the real keyboard; nothing to download. Keep it, so the check can be run again after each release.
- A press that seems to work is not enough: look at the picture after it, and at the server's log.

## What to check

**Starting a movie**
1. One tap on Play plays, with sound, on every test movie. Seconds to the first picture: ten starts each, middle and worst.
2. Resume begins at the place. Nothing of the beginning is shown.
3. Skips of 10 s, ten in a row; the line to the middle, to near the end and back. The picture goes on after each.
4. The next episode begins by itself, also in full screen. Skip intro.
5. Full screen and back, turning the phone while it plays, going to another app and back, locking and unlocking.
6. Subtitles: on, off, another one, Hebrew; the same in full screen. Another sound track. Another quality.
7. The server is stopped for 20 seconds in the middle, and started again.
8. A start with an Apple TV "near": set `localStorage["aurora-airplay-near"]` to the time now (`public/js/airplay.js`), with the server in `closed` sign-in mode. Ten starts. This was the mistake of 1.19: many took over five seconds or never began.

**Hands and pages**
9. Hold a poster on Home, in Browse, in My List, in Search and in Continue Watching: the menu comes up whole, not see-through, and every line of it does what it says (Play, Resume, Details, Episodes, My List).
10. The page behind a menu or sheet stands still. Swipe down closes it. Back closes the sheet, not the page.
11. Fields: the keyboard does not hide the field or its button, and nothing zooms in. Sign in, Search, Report, the rename field.
12. Swipe from the edge goes back to the same place on the page. Ten pages deep and back.
13. Home: scrolling is smooth, rows stop well, nothing jumps when pictures arrive. Pull to refresh.
14. Every page upright and on the side: nothing under the camera, the clock or the home bar; no words cut off; nothing smaller than a finger.
15. Trailer on Home: on the iPad it starts by itself without sound and has a button for it; on the phone it stays a picture. (The test server has no trailers: feed it a made-up answer.)
16. Faces: the picker with its moods, upright and on the side.
17. iPad: dock and rail, side by side with another app at every width, with a keyboard and a pointer.

**As an app on the Home Screen**
18. Add to Home Screen: icon and name, opens without Safari's bars, signs in and stays signed in after being closed.
19. A copy saved on the device plays with the server stopped; its subtitles and sound too.
20. An update of the site while it is open: it comes back whole.

**Everywhere**
21. Safari's console (Web Inspector) stays clean; no request answers 4xx or 5xx that should not.
22. The largest text of iOS, Reduce Motion, VoiceOver through Home, a title and the player.

## What a simulator cannot say

AirPlay to a real TV, HDR and the real decoder, sound over headphones and calls, push messages, heat, a mobile line. Collect these as a list of at most six short things for somebody with an iPhone, each with what should happen.

## The report

One table: number, device and iOS, what happens, what should happen, how often, the picture, and how bad it is (stops people, annoys, looks). First what stops people. What was not tried is said so. A picture of every page, looked at one by one, also for things that are not on this list.

A mistake in the website is mended in a branch `iphone-web` from master, one commit each, with a test where the test server can show it. The other computer runs all of the website's tests on it before it goes out.
