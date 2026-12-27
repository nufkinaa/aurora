# Changelog

Shown inside the app under What's new. Newest first; one "## version — date"
heading per release, plain bullets under it. Releases before 1.15.31 are in this
file's git history.

## 1.22.0 — 2026-12-26

- **Aurora for TV 6.5.0 and for Android phones 2.5.0.**
- **On the TV and in the phone app too, you can see what is on the server.** A small green play mark on a poster means that it starts right away, and a title's page says "On the server" or "Not on the server yet", with 4K, Dolby Vision, HDR10+, HDR, Dolby Atmos and DTS beside it.
- **The list of versions was made again there as well:** what is on the server first, then what there is to get. Each says how sharp it is, its picture and sound, its size, its languages and how many people share it, in green, yellow or red. "All files" stand in groups by sharpness, on the website too with the ones most people share first.
- **"Choose together" stands right by "Help me choose" on the TV and in the phone app too:** in the TV's side menu, in Search, and at the end of the phone's Home.
- **On an Android phone, what you downloaded has its real page.** A poster on Downloads opens the movie's or the show's own page: the picture, the story, who is in it and every season with its episodes. It works without a connection too: what is on this phone plays, and the other episodes say that they aren't here.
- A download that lost the connection just as it was done no longer stays without its picture or its subtitles.
- **Subtitles over AirPlay.** With a movie sent from an iPhone to an Apple TV, the subtitle chosen on the phone was switched on for the phone alone, and the TV showed none. Now it is the TV's that is switched on, also when you choose another one while the movie plays, and when one arrives in your language halfway.

## 1.21.4 — 2026-12-26

- **You can see what is on the server.** A movie's page says "On the server" or "Not on the server yet" right under its year and length, and a show's page says how many of its episodes are there. On every poster a small green play mark means that it starts right away, and Home, Search, Help me choose and Choose together say it in the same words.
- **Dolby Vision, HDR10+, HDR, Dolby Atmos and DTS are back beside a title,** with 4K or 1080p, for what is on the server and for the best there is to get.
- **The window with the versions was made again.** What is on the server stands first, with a tick on the one that Play uses. Each version says how sharp it is, its picture and sound, its size, its languages and how many people share it: green for many, yellow for some, red for hardly any. "All files" stand in groups by sharpness.
- The line about the versions on a movie's page opens that window.

## 1.21.3 — 2026-12-26

- **"Choose together" stands right beside "Help me choose",** in Search (Browse on a phone) and at the end of Home. It was one page further in, small and at the bottom.
- **On a phone with a low screen, and on an iPad held upright,** the button "Choose together" on the page Help me choose lay behind the bar at the bottom, so nobody could see there was one. Now it is above it, at every size.
- "Can't reach Aurora" is no longer cut off at both sides on a narrow phone.

## 1.21.2 — 2026-12-25

- **The white line around a poster is whole.** Under the mouse a poster rises a little, and the edge of its row cut off the top of the line around it: half of it on most screens, more on large ones. Now there is room for all of it, in every row.

## 1.21.1 — 2026-12-25

- **A download's page is there before the download is.** It is kept while the movie is still coming in, so whoever closes the laptop the moment it is done has all of it on the way: the picture, the story and every episode.

## 1.21.0 — 2026-12-25

- **What you downloaded has its real page.** On Downloads a poster opens the movie's or the show's own page: the picture, the story, who is in it and every season with its episodes. It works without internet too: what is on this device plays, and the other episodes say that they aren't here. Before, a poster started the movie at once, and a show was a short list.
- Play there takes the copy on this device, also when you are online. Remove is under Downloaded for a movie, and under an episode's three dots.
- What you downloaded before this version gets its page by itself, the next time Aurora is open with a connection.

## 1.20.2 — 2026-12-25

- **Downloads open without internet, also right after you signed in.** Whoever signed in, downloaded a movie and closed Aurora all in one visit was asked for a password the next time, with no connection to check it. Now Aurora knows who you are and opens on Downloads.
- **On Wi-Fi without internet, as on a plane or in a hotel,** Aurora showed an empty page and kept waiting. Now it waits four seconds, says that it can't be reached, and shows what is on this device.

## 1.20.1 — 2026-12-25

- **A movie stays sharp when the line was only gone for a moment.** When the Wi-Fi blinked or Aurora restarted, the website took it for a slow line, went down to a small picture and said the connection was slow. Now it waits until the line is back, and only a line that really is slow makes the picture lighter.
- For whoever runs a server on Windows: emptying an old stream's folder can no longer take a file the next stream has just made there.
- Code and tests that nothing used any more are gone.

## 1.20.0 — 2026-12-24 (TV 6.4.0, phone 2.4.0)

- **A character for every mood.** Fifty new ones to pick as your face, 94 in all, and most of them are in the middle of something: a boxing kangaroo with its coach, a cow that meditates, a cake that turns 29 again. They are sorted by mood (Happy, Chill, Cozy, Cheeky, Angry, Dreamy, Neon, Movie night) on the website, the TV and the phone.
- **Damaged movies are found before somebody presses Play.** At night, when nobody watches, the server looks through every file once and tells whoever runs it which movies have broken parts, and where. It changes and deletes nothing.
- **Admin, Network: what the line does and what it can do.** What goes out and comes in right now, how fast the line is (measured on a press, and by itself once a week at night), and how many people can watch at the same time.
- For whoever runs a Linux server without root: `deploy/linux/install-user.sh` keeps Aurora running and up to date as services of your own account.

## 1.19.1 — 2026-12-24 (TV 6.3.1, phone 2.3.1)

- **Movies start on the iPhone, also with an Apple TV in the house.** The website moved the movie to an address for the Apple TV while it was still starting. Many a start then took more than five seconds, and some never showed a picture. Now the movie begins on the address it stays on, and a start that stands still is pressed again by itself.
- **More movies play on Apple devices as they are.** An MP4 with an HEVC picture often carried a name that Safari and AirPlay refuse, and was tried for seconds before it was converted. It now goes out under the right one.
- **Downloaded has a calmer sign.** The violet arrow looked like a button to download. An episode that is here now has a small play mark before its length, and those that are not here are darker, on the website, the TV and the phone.

## 1.19.0 — 2026-12-24 (TV 6.3.0, phone 2.3.0)

- **A season says which episodes are downloaded.** A small violet disc with an arrow stands beside each one whose file is here; the green check still means watched. The same on the website, on the TV and in the phone app.
- **And which one is yours.** The episode you stopped in says "You're here" and has the aurora's light round its picture (on the TV the words alone). When you finished one, the next says "Up next". A link to a later episode no longer folds yours away.
- **Trailers on Home play on the iPad too**, and on other tablets, upright and on the side: after a few seconds, without sound until you turn it on. On a computer they now also play in a narrower window. A phone keeps the picture. Settings, Watching turns them off.
- **Scrolling is lighter on phones, tablets and older computers.** The night sky behind the pages stands still while you scroll. It used to slide along a little, and its few twinkling stars went on. On Home that was about a quarter of the graphics work.

## 1.18.2 — 2026-12-24

For the server only. Nothing looks different.

- **No small stop for everybody while a movie downloads.** Each time the server kept somebody's place it waited for the disk, about a sixth of a second when a download was writing to the same one. It no longer waits, and a power cut still costs only the last few seconds.
- **While the drive is full** the server no longer tries to write the same large file every two seconds. It leaves the room that is left to the small ones, such as what you're watching.
- For whoever runs the server: a backup can only be read by those who may read the passwords inside it. After restoring one with sudo, the files belong to the server's own user again. `AURORA_STORE_SLICES=0` in `.env` writes large files in one go, as it once was.

## 1.18.1 — 2026-12-24 (TV 6.2.1, phone 2.2.1)

A small one: what stood out when every screen was looked at once more.

- **A title has one score, wherever you see it.** On a card it could be another number than on the title's own page.
- **Home says why it suggests something** four times out of five. It was under half.
- **"Trailer" stands in the top line** on phones and tablets, no longer on somebody's face. It and Back can be read over a pale picture too.
- **"Not for me" has the same sign everywhere**, the thumb down. On the TV, Undo takes the message away with it.
- **Leave an episode near its end on the TV**, and the words beside "Continue Watching" are about the next one, like the card.
- **The description on the TV's Home** can be read to its end over a pale picture.
- **"Movie" and "show"** are the words everywhere now, in the Calendar and in the ideas on Home too.
- **When something goes wrong on the server you hear it at once.** Some pages waited until they gave up.
- For whoever runs the server: a "Forgot the password" request says which device asked, and whether that person has been there before. And a data folder that could not be claimed at the start, because the disk was full, is claimed once there is room.

## 1.18.0 — 2026-12-24 (TV 6.2.0, phone 2.2.0)

Aurora finds its own way back: after a restart, a power cut, a bad line or a drive that drops out, your movie goes on where it was. And a great many small things that were wrong are put right, on every device.

- **Please update soon if your server can be reached from outside.** Who gets in, what stays after signing out, and Children mode were made stricter.
- **A new password signs out all your other devices**, TVs and phones too, and it says so before you press Save. Until now only other browsers were signed out.

**Watching**

- **After a crash or a power cut a movie goes back about five seconds**, not up to 35. With many people watching it is about six and a half.
- **HDR movies keep their colours when they have to be converted.** Some turned grey, or green and purple, and stayed so to the end.
- **"Skip intro" and "Skip recap" come at the right moment more often**: in a file whose sound begins after its picture, in another cut of an episode, and in an episode that has only just come.
- **The next episode is the right one**: after a file that holds two, after a special, in shows with hundreds of episodes, and never one that is only announced. An episode you stop in its end credits counts as watched, and what you take off "Continue Watching" stays off until you watch the show again.

**Subtitles and sound**

- **Subtitles inside a movie come much sooner on the TV and the phone.** The whole movie had to be read first: in a test the first line came after 1.3 seconds instead of 13.
- **Hebrew subtitles that Aurora makes are ready much sooner**, and somebody who waits for them goes before what is made ahead.
- **Subtitles are in time on the TV and the phone**: a line comes with its first word, at another speed too. A Hebrew line that begins with an English word reads the right way round, and when two people speak in two colours, both are there.
- **What you choose holds.** "Your language" and "Start with subtitles on" in Settings count again, also after you once picked something else in the player. A sound chosen just before a jump is not lost, and no movie starts in its makers' commentary.

**Home and lists**

- **Suggestions fit better**: nothing that is only in cinemas, nothing you said "Not for me" to or have already loved. "Help me choose" shows its first title at once, leaves out what you have watched, and on the TV its Play starts the movie.
- **New and Popular are complete again.** Movies from January to April were missing, long lists ended too early, and after one bad minute at the catalogue a row stayed thin for hours.
- **The Calendar opens on today**, also when it was left open over the night. A festival premiere is no longer taken for the day a movie comes to cinemas.
- **Your hours are counted right.** Wrapped goes by your own clock wherever you live, and what you watched away from home counts in full. The admin's Watch time shows the hours people really watched, not the one they pressed Play in.

**Search**

- **Search finds what you mean more often**: a number written as a word or the other way round, a short form, a wrong year, a name in another language, and Hebrew typed with the keyboard still on English.
- **Ask in your own words, and the answer comes sooner**, also when several people ask at once. Who asks for shows gets shows.
- **The TV understands more of what you say**: it listens the moment you press the microphone, hears a long sentence to its end, and knows what "second season, first episode" means.

**The TV**

- **After a restart of the server a movie goes on by itself, with its subtitles**, as soon as the server is back. It could take a quarter of a minute more. The posters are back at once, and nobody is asked for a password.
- **There is less to wait for**: on a far line a page no longer waits for the answers of the one before it. "More like it" is there the moment a movie ends, a full-screen trailer begins in a picture your line has room for, and after signing in with a code the TV goes on within a second.
- **My List opens as quickly as the other pages**, however soon you press OK. Every second time it had taken up to three times as long.
- **Two quick presses of OK on a poster open its page, and no more.** The second one had pressed Play there.
- **DOWN shows the time line again** while a show plays. It had opened the list of episodes; that is a button under the line.
- **The menu and the player's panels open as you press the arrow**, not when you let go of it. When you let go of a held arrow the movie goes there at once, and "Skip intro" no longer thinks about it for half a second. When a title leaves a list, you stay where you were.
- **One bad start no longer costs the TV its best picture and sound.** Dolby, DTS or HDR could stay off for a month because the soundbar was still waking up. And old DivX and XviD movies no longer play as sound over a black picture.
- **"Surround sound" switched off is stereo again**, and Clear voices and Quiet night work in movies with 5.1 sound too. The same on the phone.
- **The TV falls asleep again over a paused movie.** And a movie no longer ends because the remote fell asleep or the TV changed its resolution.
- **Switched on again, the TV knows what happened meanwhile**: what you watched or added on your phone is on Home, in My List and on a page that was left open. On the TV's own home screen, what you took off stays off.
- **Updates choose a better moment**, from the next one on: the question comes when the remote rests, "Later" holds for that version, and a download that broke off goes on from where it stood. The app is 46 MB instead of 52.

**Watching and choosing together**

- **Who joins comes in where the others are**: the movie opens at their place right away, after about three seconds instead of five, and in step with them.
- **One screen that hangs no longer stops everybody again and again.** And a jump, a pause or the next episode pressed while all are waiting holds for everyone.
- **"Choose together" begins with titles nobody in the room has seen**, and not with the ones from another night. A connection that drops for a second no longer counts as leaving.
- **Playing on the TV from your phone works under its screensaver too**, and never starts a movie's sound unseen behind another app.

**The website**

- **On a very slow line the first picture comes after 0.75 seconds instead of 2**, and after a far jump it comes sooner too.
- **Subtitles chosen during AirPlay reach the TV**, and turning them off does too. Movies that were prepared overnight play there again.
- **When a press did not get through, the website says so in words.** While the server starts again it stands on the device's own copy, instead of the browser's empty page.

**The phone app**

- **From one episode to the next the phone stays on its side.** It turned upright and back, with its bars over the movie.
- **You are told "ready to watch" only about what you asked for**, once, and the message goes away when you have opened it. A title recommended to you twice no longer rings twice. The same on the TV.

**Downloads and the library**

- **A restart or a power cut no longer costs a download its progress**, nor the copy your phone is waiting for.
- **Good copies are no longer thrown away**: short movies, titles with a word like "trailer" in them, and the dubbed copy you picked yourself. The next episodes come in the quality of the one you have, and "Get another version" never leaves you with none.
- **Large files take less time.** In a test a movie of 8.7 GB was ready to be saved at Best in a browser after 42 seconds instead of 68. One you send in by hand is in the library at once, and goes on after your phone changed networks.
- **More titles are recognised**: names typed without their accents, Hebrew names, remakes, and episode numbers above 999. A new library has its words and posters sooner, and a trailer lying beside a movie is no longer played as the movie.
- **What you put in the library or delete from it yourself always shows.** Since 1.17.0 the server could stop looking at its folders until its next restart.
- **A drive that drops out does no harm.** The library is not emptied, nothing half read is kept as the whole, and a title that lies on two drives plays from the one that answers.

**The admin**

- **Make room is more careful**: it no longer offers what somebody is in the middle of, what they come to next, or what was copied in today, and "Always keep it" holds for the tidy-up too.
- **Fewer false alarms on your phone**: a network drive that restarts, a restart you asked for or a second without internet is no longer told as a disaster. A server that keeps crashing now is.
- **On a rented server, turn on "Steady sending" once more** (Server, Network: run the line shown there, then press Turn on). On a test line a jump then came after 0.3 seconds instead of 1.6.

**The server**

- **Who comes during a restart waits and is answered**, also without the keeper, instead of being turned away.
- **There is more room when many watch.** Thirty large movies at once take 0.8 of a processor core instead of 1.8 (on Linux). In a movie that has to be converted, looking for a scene no longer means waiting for the places you have already left.
- **A full disk or a damaged file no longer stops everything**: whoever is watching goes on watching, and Aurora starts again after a power cut. The daily backup is made also on a computer that is on only in the evening, or when the backup drive is switched off.
## 1.17.0 — 2026-12-23 (TV 6.1.0, phone 2.1.0)

Everything is quicker, on every device, and Aurora is at home on a tablet. No picture and no sound was made smaller for it.

**Home**

- **The large picture is only for suggestions now**: a movie or a show you have not seen, with one true line that says why it is there ("Because you loved Arrival"), and another one leading each time you come. Not for you? Say so in its menu, and the next takes its place.
- **What you are watching stands right under it**, whole, on the first screen, with the episode, what is left and when it ends.
- **While a trailer plays, the horizon shows how far it is**, with the same light and small sun as a movie you are in (website and TV).
- **"Ready to watch"**: what you asked for and has come waits there until you begin it. You can take it off the row.

**You, Settings and Downloads**

- **You is a page of its own** on a phone and a tablet: what you have watched, your year, your taste, and every group of Settings one press away. A group took two presses and takes one.
- **Downloads is what is on this device**, nothing else. What Aurora still fetches stands over it as "Getting ready".
- **A film that is gone from the server** says so, and offers to get it again, instead of failing at Play.
- **A new name loses nobody their hours**, on You and in Wrapped.

**A tablet**

- **The places stand at your thumb**: a dock when it is upright, a rail at the left when it is on its side, and pages laid out for its size (the iPad mini and a split view too).
- **Everything is large enough for a finger**, the player's line above all, and the time shows over it while you seek.
- **Turning it keeps your place**, the open menu and what you typed.

**The TV**

- **Play starts the movie in about half a second** (it was three to five and a half). What a start needs is fetched while you look at the title's page, and the first picture no longer waits for the whole index of the file.
- **Ten seconds back is there at once.** The last 25 seconds stay in the TV's memory.
- **Pages turn without a wait**: Movies, Shows, My List and a title you rest on are ready before you press.
- **Everything moves more evenly**: the player's line glides with twice the pictures while you hold a key, long walls of posters no longer stumble, and the menu is there a third sooner.
- **Aurora opens in under a second**, with the large picture already there. Home is made while the server is asked.
- **A title has its name at once**, in letters, until the drawn one has come (it could stand there without one for five seconds).
- **The player's list of episodes** begins with the first of the season and names each one once.
- **"Not for me" can be taken back**, on Home and on a title's page.
- **When Aurora doesn't answer it says so**, with "Try again", instead of "No episodes yet". And LEFT opens the menu from everywhere in Search.
- **An update no longer makes the app slow for a day.** Android used to learn it anew each time; the update now brings that knowledge along (from the next update on, Android 12 and newer).

**The website**

- **"Top rated" is the top rated**, here, on the TV and on the phone: The Shawshank Redemption first, not a movie that isn't out yet and that nobody has rated.
- **It loads less**: Home on a phone is 2 MB the first time instead of 3.4. No picture is fetched twice, and fewer are fetched that nobody may look at.
- **It opens from the device's own copy** and asks the server behind it; a page's code comes in one file instead of sixty. On a phone with a far line, Home stood after 1.0 second instead of 2.8, and a title opened after 0.15 instead of 0.76.
- **Movies start sooner**: what a start needs is ready while the pointer rests on Play or the finger comes down.
- **The keyboard no longer covers what you type** in a menu or a dialog, and news on the screen no longer lies over an open menu.
- **What you press before a page has finished loading stays pressed.**
- **A movie that has to be converted starts even when the server is busy**: with two others being converted, a third was refused for 14 seconds and gave up; now it plays in about two, in 720p. A 4K movie goes on in half the time, and the next episode is there at once.
- **Safari finds its way back by itself**: when a part of the site was lost on a bad line, or after an update, "Try again" could bring the same failure again until the page was closed. Now it asks for everything anew.
- **An iPhone on its side**: Downloads, You, Settings, What's new and Search stand clear of the camera, small buttons are large enough for a finger, and Back to Home stands where you left it.
- **Menus and sheets stand still on an iPhone**: the page behind them no longer moves with the finger, and Search no longer zooms in when the phone is on its side.
- **On an iPhone and an iPad one tap on Play plays**, with sound, and the next episode begins by itself, in full screen too. Safari had left the movie standing still until a second tap.
- **The player's panels no longer cover the movie**: picture and subtitles stay beside or above them, upright and sideways.
- **Undo always brings it back**: the last movie taken off "Continue Watching" or "Ready to watch" could stay away until Home was opened again.
- **A jump back starts at once.** On a slow line the player first finished loading the place you had left, up to two seconds long.
- **At the end of an episode** the card for the next one no longer lies on the keys or the subtitles of a small phone, and "Start over" never lies on "Back 10 seconds".
- **Your place is kept when the app goes to the background.**
- **It stays quick however long you browse.** On phones and small tablets every page with a large picture had stayed in memory. The stars rest when nobody touches anything, which keeps the device cooler.

**The phone app**

- **A film no longer waits for the phone's own screen** (one to five seconds).
- **The first seconds are never an empty sky**, and a notification opens its page at once.
- **Two quick presses open one page**, a film that ends under a held finger is not left at double speed, and "Mark as watched" undone gives your place back.

**The admin**

- **Everything opens faster**, on a phone above all: the Library after 1 second instead of 28, Make room after 3 instead of 59, People after half a second.
- **What people watch is followed as it happens**: a jump or a pause is there at once.
- **On an iPhone and an iPad** sheets stand on the keyboard instead of behind it, and nothing runs into the next column.

**The server**

- **A restart turns nobody away** when Aurora runs under its keeper: requests wait for the next server instead of failing. (Restart the keeper itself once after this update.)
- **"Make room" no longer holds everybody up** (half a minute, on a large library).
- **It no longer stands still** while a film lands, thirty people come home at once, or the lists are made: those are done a few milliseconds at a time. Its longest pause on a busy evening fell from 160 to 60 ms.
- **A finished download is in the library at once**, copied 3 to 12 times faster on Windows; poster and subtitles follow.
- **A damaged place in a film** no longer stops it or plays twice.
## 1.16.5 — 2026-12-23

**Please update soon if your server can be reached from outside.** Only repairs of who gets in and what is asked for:

- The sign-in wall and Children mode read an address the way the server itself does.
- Wrong passwords are counted before they are checked, and for the person they are about.
- Google's way back and a download's poster take nothing from an address that Aurora did not put there.

## 1.16.4 — 2026-12-23

- **A request for a download is taken with its own fields only.** Update soon if other people have a profile on your server.

## 1.16.3 — 2026-12-23

- **Signing in with Google is finished only by the browser that began it.** Update soon if people sign in to your server with Google.
- **Google sign-in in an iPhone's Home Screen app** comes back to Aurora by itself, and a sign-in that failed says so with a way back.

## 1.16.2 — 2026-12-23

The website on an iPhone and an iPad.

- **Every line of a menu that leads to a page works again**: hold a poster or press its three dots, then Play, Resume, Details or Episodes. On an iPhone they opened the page and left it again in the same moment.
- **Menus and sheets are drawn whole.** Safari blurred only a part of what lay behind them, so posters showed through the words.
- **The finger that held a card** no longer presses what has come up under it, and a press beside a menu only closes the menu.
- **A press that rolls a little** counts as a press, not as a pull.

## 1.16.1 — 2026-12-23 (TV 6.0.1, phone 2.0.1)

The last round of testing: somebody with fresh eyes walked through the website, the phone, the TV and the admin page, and this is what they stumbled over.

- **A film goes on where you stopped at once, untouched.** Some films (Arrival and Troy, for example) could not be resumed in the middle: after three seconds of trying, the server made a smaller copy. Now they start in one second with their own picture.
- **A double click on Play** started the film twice, one of them unseen, and Back led nowhere.
- **One name for one thing.** Every label and sentence says movie now; "Choose together", "Share" and "Versions" have one name each, on every device. Science fiction is one genre in Browse, not two.
- **"10 seconds" is ten seconds**, however quickly it is pressed.
- **Back** from a film that was opened out of a person's list returns to that list.
- **An episode says when it is on its way** onto this device, in its own row.
- **A child's Home** is never empty, and its large picture shows only what they may see.
- **On the TV**, "Who is this?" leaves the film bright and stands beside it; large names keep the tails of their letters (y, g, and the Hebrew ones).
- **Small phones, large text, and a phone on its side**: the button is on the first screen, and nothing lies over anything else.
- **The door**: Enter opens the name you typed, and the field stays where it is while you type.
- **Admin**: search fields keep their word, the search knows ordinary words (Hebrew too), two open pages no longer undo each other, and wrong passwords are slowed down.
- **A sound system that says it can play a format and then stays silent** is asked three times at most, not at every film.
- **Subtitles** too long for one line break into two of about the same length.

**The phone app**

- **A film saved on the phone goes on where you stopped**, also when you had stopped on the TV.
- **Without a connection** Aurora opens your downloads at once instead of looking for the server first.
- **What a download will take is honest**: the sizes are those your phone will really get, only what fits is ticked, and a smaller size never makes a copy larger than the film.
- **Another film is no version of this one.** "Get another" offered a different film whose name shared a word; it no longer does (on every device).
- **Subtitles, sound and speed while the phone is upright**: the picture moves up over the panel, so you see what you change. The languages stay in their order, whichever you choose.
- **While a finger seeks**, only the picture of that second stands there; the keys and the subtitles step aside.
- **Watch together asks who is coming first**, as on the website, and then starts.
- **Help me choose**: Back goes to the last one of the kind you asked for.
- **Pull Home down** to look again. "Mark as watched" has an Undo. A show's page says when an episode is on its way.
- **A phone on its side**: nothing lies under the camera or under Back.
- **A swipe from the edge** goes back and no longer moves the film, and the notification's keys jump ten seconds instead of going to the beginning.
- **A jump on the line lands at once.** Films with few whole pictures in them could take several seconds to show the new place; the app now goes to the whole picture beside it (on the TV too, after a held key).

## 1.16.0 — 2026-12-23 (TV 6.0.0, phone 2.0.0)

**A whole new Aurora**, on the website, the TV and the phone at once.

- **The horizon.** The picture ends on the edge of a planet; its line is lit green to violet as far as you have watched, with a small sun where you stopped. The player's timeline is the same line. Behind everything: a still sky of small stars. One white button that plays, clear glass or plain words for the rest, no box in a box. Letters: Mona Sans.
- **Your face came to life.** Every old icon was drawn again as a character of Aurora's own, and eight are new (one of them Herb, a cannabis leaf, among the snacks): 44 of them in 14 kinds of art (clay, cut paper, pixels, stickers, neon, origami, watercolour, comic, a cartoon of the 1930s, simple shapes, felt, light, crayon, a space poster). Everybody's face turned into its new self on the colour they had; it blinks where it stands large. The TV can change it too now (Settings, Your face), and somebody new gets one that few people have. Drawn in code, in tools/faces.
- **The website was written again**: a quiet bar on a computer (Home, Movies, Shows, My List, search, your face), a dock of five on a phone, Home that opens on what you are watching, one menu for every card, one sheet for every question, Settings in five plain groups, search with one answer that never moves, a player with two panels instead of nine menus. A fifth of the old style code (175 KB for 830 KB).
- **The TV app**: one panel instead of seven kinds of dialog, five places at the left, title pages with one button and five quiet tools, a player with everything in one gear.
- **More air on the TV.** Everything stands an eighth smaller on the same screen, the title is larger and lower, and the picture is at the right beside the words, whole. The website does the same in a wide window.
- **Home shows you things again, calmly.** Leave Home alone for ten seconds and its picture goes on to a title picked for you, then the next; touch anything and it stays where it is. What you are watching always comes first and comes back.
- **Trailers in the picture, quietly.** On the TV and on a computer a title Aurora suggests plays its trailer after five seconds of rest: without sound, once, and then the picture again. The name comes down to make room, on the website the light behind the words follows the film, and a button turns the sound on. Never for what you are already watching, on a phone, on a slow line, or for who asked their device for stillness; Settings, Watching, "Trailers on Home" turns it off everywhere. Without sound is without a sound track: a soundbar that takes the film's own sound stays silent too.
- **The picture's light goes on behind the words**, on the website in a wide window and on the TV. Its own colours run out into the night, and the stars stand all over it. A very bright picture gets a soft shade where the words are.
- **The faint line round every poster is back**, at 12 % where it was 30 %: dark posters have an edge again, and it no longer looks like a box.
- **The phone app** has the website's pages, made by hand for a phone: five places, sheets pulled down with a finger, episodes and trips saved with one question.
- **Critic matching.** Aurora looks for people who rated what you rated the way you did, and suggests what they loved. Tested on 32 million ratings (MovieLens, GroupLens, University of Minnesota): people whose taste matches yours above 80 were too few to answer for most films, so Aurora asks the same question film by film: what did the people who loved what you loved also love, and what did they dislike. A verdict at the end of a film (Loved it, It was good, Not for me) counts at once. The server needs `data/alsoloved.bin` for it.
- **Help me choose** offers one title at a time and says why; **Choose together** is one room that is still there when you come back.
- **The copy you choose is the copy that plays**, on every app (it used to play the "best" one).
- **Watch together is for the people you ask in.** Pick them from the title or from inside the player; nobody else sees it. A link still works.
- **Recommending**: the people you send to and hear from come first, then who might love it, with a search field for a long list. When they loved it, you hear so once.
- **Finds you again**: a film left for more than a day starts 20 seconds earlier; a film's end time is on its page ("ends 22:41"); what you have watched is one list you can clean.
- **Downloads** that found nothing keep looking for 14 days and say so; what nobody watched for 60 days is offered for removal, never taken.
- **Best means the film as it is.** Every format was followed from the file to the screen, on the TV, the phone and the website:
  - **The TV and the phone app** play the original file, untouched, wherever the device plays it: 4K, HDR10, HDR10+, Dolby Vision, and Dolby Digital, Dolby Digital+ with Atmos, TrueHD, DTS, DTS-HD and DTS:X straight to a sound system that takes them. A film with several sounds in one language now plays the best one the device takes, not simply the first.
  - **Only what cannot play is converted.** A sound the device or the sound system does not take becomes Dolby Digital 5.1 where the TV takes that, else 5.1 AAC; the picture is not touched. A sound system that says yes and stays silent used to end in a compressed picture; now only the sound changes.
  - **A TV box whose screen was off, or without HDR**, was sent a 1080p version of every HDR film. A box that fits the picture to the screen by itself now gets the original, and Aurora asks again when the screen or the sound system changes.
  - **Saved on the phone at Best**: the film's own file, every language in it, wherever the phone plays it; else the same picture with the sound's own channels (it was always stereo).
  - **On the website** Best stays best, also on a slower line, and is remembered for that device; a slow line offers Automatic instead of quietly dropping. 5.1 where the browser has it.
  - **Dolby Vision profile 5** (many streaming releases) showed green and purple wherever it had to be converted. Now in the right colours. HDR films made smaller for a phone, and pictures cut from HDR films, were grey; not any more.
- **Faster.** On a slow phone with a 3 TB library, against 1.15.55: Movies opens in 0.43 s (3.4 s), a scroll runs at 99 frames a second (32), a page takes 10 MB (23). On the TV the film is loaded while the screen changes to 24 frames, which was the longest wait at a start.
- **The right film.** A folder's name alone was a guess: "Avatar Movie" on disk was shown as James Cameron's Avatar, and is Avatar Aang. A film that is clearly longer or shorter than the one it was taken for is now looked up again, and the one as long as the file wins. The large picture behind a title is full HD and no longer has the film's name printed in it a second time.
- **The admin page, second try**: see 1.15.57.
- The x on Continue Watching cards is gone: take a title off from its menu.
- **The Calendar fills itself.** The next episodes of shows you have seen more than half of, the sequels and prequels of films you watched, and what is on your My List, each once; more than half of the newest season counts too, and what somebody said they did not like stays out. "Follow" is gone: what people followed is in their My List, and a new episode of a show you were through with is ready by itself.
- **Two devices at once**: what you begin, finish or take off on the phone moves on the TV's open Home and My List a second later.
- "Other versions" in the player goes back to the page you came from, so Back passes it once.
- **The TV's own home screen**: a film pressed there opens wherever Aurora was left, not only when it stood on Home.
- **One wording when the server is away**, "Can't reach Aurora", on the website, the TV and the phone (it was said in sixteen ways). The time a film ends is said only when the film is here.
- On a machine that is on the network twice, Aurora names the address devices should use, and AirPlay uses it. (The house PC was on a weak and a strong Wi-Fi at once and gave out the weak one.)
- A release whose file names are too long for Windows no longer counts as "the disk is full" (with an alert to the admin): the next copy is taken at once. When the disk really is full, the page says "Waiting for room on the disk", not that the admin has to say yes.
- Wrapped counts "Silo S3E1" as Silo, with its picture. On the TV it is the gold star in the menu at the left until the year ends.
- Continue Watching on the TV shows the title's own picture. It was the frame you stopped at, and that was often black.
- **Children mode keeps a parent's own to itself**: on a parent's account a child no longer sees what the parent watched, searched for, or is told somebody loved. A TV that was paired again no longer loses the age limit.
- **Two films of one name** ("Dune", 1984 and 2021) each get their own folder, picture and words. A new one used to land in the other's folder and count as another version of it.
- **A download that waits for tomorrow** no longer holds room on the disk, and starts at once when somebody picks a copy that is there now, or is about to watch it. "Make room" never offers the version somebody chose or is in the middle of.
- On the TV a button gives under OK, in the same frame.
- **The phone's small window** goes on to the next episode, follows a watch party into the next film, keeps its subtitles, and lives through a locked screen.
- The phone says "Troy is ready to watch" while Aurora is closed too. It only did so while it was open.
- **In the player on the TV and the phone**: another language goes on from the same second (it could go back to the beginning when the server was busy); a lighter picture keeps its 5.1; "Skip intro is at the wrong place" also takes that button away from the episode; watching together, everybody gets the file of the one who leads; back into a film that had just ended from the phone, and it plays.
- **Children mode downloads nothing**, and what lands is announced to a child only when it fits their age. Copies saved on a phone or computer are shown to a child by the same rule, also with no server; one nobody knows an age of stays hidden until the grown-up is back.
- **Watching together, back from another app**: the phone goes to where the others are by now, instead of taking them back to where it stopped. When nobody looks, the film stands and waits for the first one back. A film alone stays paused until you press Play.
- **Whoever joined a party made on a title's page, or stayed for the next episode**, got a film that stood still: the party was never told that it plays. It begins with the film now.
- **Website: a film you come back to shows its picture at once.** It lands where the nearest piece of the stream begins, a few seconds earlier, instead of loading everything up to the second first: measured on a thin far line, 1.3 seconds instead of 7, and on a good one 0.3 instead of 0.8.
- **A show's first episode stays.** It is never tidied away after watching, so the next person can begin the show at once; it is offered for removal like a film, when nobody watched it for the days set in the admin.
- **On a phone the picture shows what it is of.** A phone has room for a third of a wide picture, and Aurora picks which third. It took a wall for a face now and then ("East of Eden"); it looks at what is in focus now, on the website and in the app. Tuned and compared by eye on 630 pictures.
- **Another version of the subtitles is one press away**, right under the language ("Another version, 1 of 2"); it was behind "Not in time?". On the website the subtitles stand beside the open panel, not under it.
- **A screen that is stuck in a watch party is waited for.** A TV or phone on a bad line was left up to 23 seconds behind after a jump; now the others wait for it after 6.
- **A slow line is known sooner**, and with less asked of it: 43 seconds instead of 58, three test downloads instead of six (on 800 kbit/s). A trailer on Home waits until the line is known to carry one; on the TV two that did not come in time are the last.
- **"Getting ready, 40%"**: a film the server first has to make fit for the phone says how far it is.
- Fixed: "Keep the next episode with me" on the website missed its moment on a slow line; "Switch profile" on the phone closed the app now and then; a title's drawn name that was half black on the night ("The Queen's Gambit").
- **Hebrew subtitles: the dash of a conversation stands at the start of its line.** In the many files written for old players Aurora put the full stop back in its place, but left the dash at the wrong end ("שוב-."): 240 lines in one film. Quotation marks and "?!" go to their right ends too (163 of 209 Hebrew files on the house server were affected).
- On Android Chrome a film saved onto the phone waits for Wi-Fi unless you say otherwise.
- Asking for a profile of your own is done on a phone or a computer; the TV shows a code to sign in with.
- The last way to sign in cannot be taken off an account by accident.
- Fixed: somebody who asked for a profile with only an email could not sign in after the yes. A picture size Windows held for a moment was counted as broken for ten minutes.
- Gone with the old look: 24 routes, the Aurora Browser page, the old stylesheets, and every setting that asked something Aurora can decide by itself.

## 1.15.57 — 2026-12-22

The admin page only; the TV and phone apps stay at 5.9.17 and 1.1.14.

- **Everything can be found.** On a computer a menu at the left shows all five places and all twenty pages, each with its icon and a number where something waits. On a phone the search button opens the same map, and every place shows its pages as tiles. Each place has its own colour.
- **Who watches what, to the second.** Poster, episode, person, device, the running clock ("20:31 / 51:00"), how long they have been at it and when it ends. It moves by itself and a pause shows at once. First on Home, whole on Activity, and on the person's own page.
- **Activity is live**: under the viewers, every other screen that has Aurora open and what it is doing. Press one for its device and address. The charts moved to Watch time.
- **Home says what waits for you**, then the house in numbers: watched today, how fast a film starts, downloads, free space, converting, running time.
- Restart and Update say who is watching and until when before they do it.
- People shows who is here and who came last, the rest when asked. "Help them sign in" has the three ways in one place.
- A problem is named in words ("The newest backup could not be put back", not "backup-drill").

## 1.15.56 — 2026-12-22

The server and the website; the TV and phone apps stay at 5.9.17 and 1.1.14. Nothing new to look at yet: this is what the coming redesign stands on.

- **The server no longer restarts by itself.** It was not a leak: large caches lived in memory and the watchdog's limit was fixed at 1,300 MB whatever the machine. The caches are on disk now (data/cache/cache.db, a bounded part in memory), the limits follow the machine, and above them the server tidies up first and restarts only when nobody has watched for a while. If it does restart, films go on where they were.
- **On nufurora once, when nobody watches:** `pm2 delete aurora && pm2 start ecosystem.config.js && pm2 save` (a plain restart keeps the old memory settings).
- **Films no longer stop on an iPhone.** A converted film's playlist stopped growing whenever the encoder rested; the phone now gets the whole film's playlist at once. Two people in the same film no longer stop each other's stream with a jump. AirPlay picked up again answers at once.
- **Continue Watching follows what you watch now**: the episode you watched last leads, not the furthest one from long ago. (The x on its cards goes with the redesign.)
- **Watched episodes stay two more days**, and longer while somebody else on the server is about to get to them.
- **The next episode comes earlier**: three minutes into the one before, and when few people share it, the one after that right behind it.
- **A new admin page** in five places (Home, People, Library, Activity, Server), made for a phone first. Every check says in plain words what is wrong and where to press.
- **Home** shows at most eight rows and no title twice.
- **Ready for 3 TB**: measured with 2,500 films and 7,500 episodes. A film that lands or goes makes the server read its own folder only (it used to read the whole library), search does half the work per key, posters are made ahead and nobody waits more than 0.4 s for one.
- Fixed: a title's drawn name lost its transparency; streaming a source from the list; Resync while a title plays; a second seat when joining Pick together by QR; the reset wall after a reload.
- About 30,000 lines nothing used are gone (code, tests, pictures, old looks), and the full test run takes two and a half minutes.

## 1.15.55 — 2026-12-11 (TV 5.9.17, phone 1.1.14)

- **One clean look** (website, TV, phone). Website: every button, chip, filter and the search field wear the top bar's clear glass (no grey), in three sizes (48 / 40 / 34 px) and one weight; a main button that cannot be pressed yet is an unlit key. Tabs are words with one small lit mark (the top bar and a phone's tab bar, a show's seasons, the Calendar's and the Household's switches); filters keep a violet capsule; a title's score, year, length and genres are words, FILM / SERIES a label.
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
