// What's new, for the TV and the phone app: this round in three things, the older ones shorter. The one
// file to change at a release (with the website's, public/js/screens/whatsnew.js): what was in NOW moves to
// the top of EARLIER.
import type {NavSection} from './navSection';

/** Where "Try it" goes; a thing without it is only told. */
export type NewsPlace = NavSection | 'Watched' | 'Wrapped' | 'GroupPick' | 'YourFace' | 'trip';
type Thing = {title: string; what: string; to?: NewsPlace; /** said on one of the two only */ on?: 'tv' | 'phone'};

const NOW: (Thing & {icon?: 'home' | 'sparkle' | 'play'})[] = [
  {
    icon: 'play',
    title: 'On the server, or not yet',
    what: "A green play mark on a poster says that it starts right away. A title's page says it in words, with 4K, Dolby Vision, HDR, Atmos and DTS beside them.",
    to: 'movies',
  },
  {
    icon: 'sparkle',
    title: "Can't agree? Choose together",
    what: 'It stands right by Help me choose now. Everyone says yes or no on their own phone, and Aurora shows what you all like.',
    to: 'GroupPick',
  },
  {
    on: 'phone',
    icon: 'home',
    title: 'Downloads have their real page',
    what: "A poster on Downloads opens the movie's or the show's own page, with its picture, its story and all its episodes. It works without a connection too.",
  },
  {
    on: 'tv',
    icon: 'home',
    title: 'Your episode, at a glance',
    what: "On a show's page the one you stopped in says You're here, or Up next when you finished the one before it. A small play mark before the length says that an episode is downloaded.",
  },
];
const EARLIER: Thing[] = [
  {title: 'A character for every mood', what: 'Happy, Chill, Cozy, Cheeky, Angry, Dreamy, Neon or Movie night: pick a mood, then your face. Fifty are new, from a boxing kangaroo to a cow that meditates.', to: 'YourFace'},
  {on: 'phone', title: 'Your episode, at a glance', what: "On a show's page the one you stopped in says You're here, or Up next when you finished the one before it. A small play mark before the length says that an episode is downloaded."},
  {title: 'Your movie goes on where it was', what: 'After a power cut it goes back about five seconds, not half a minute. And when the server was away for a moment, the movie goes on by itself as soon as it is back.'},
  {title: 'Subtitles are there sooner', what: 'The ones inside a movie no longer wait for the whole file, and the Hebrew ones Aurora makes are ready much earlier. Your language in Settings holds for every movie.', to: 'settings'},
  {on: 'tv', title: 'The remote answers at once', what: 'The menu opens as you press, and a movie jumps as you let go of the arrow. DOWN brings the time line again. The microphone hears a long sentence to its end.', to: 'search'},
  {on: 'phone', title: 'Search finds what you mean', what: 'A number written as a word, a wrong year, a name in another language, or Hebrew typed with the keyboard still on English: Aurora understands. You can also ask in your own words.', to: 'search'},
  {title: 'Home has a new idea every time', what: "The large picture is something you haven't seen, and it says why it is there. What you're watching stands right under it.", to: 'home'},
  {title: 'Quicker everywhere', what: 'Opening Aurora, going from page to page and Play take a fraction of the time they took.'},
  {on: 'phone', title: 'You, in one place', what: "What you've watched, your year, your taste and every setting, each one press away.", to: 'settings'},
  {on: 'tv', title: 'The TV knows what you did', what: 'Switched on again, it shows what you watched or added on your phone meanwhile.', to: 'home'},
  {on: 'phone', title: 'Good copies stay', what: 'Short movies and dubbed copies you picked are no longer thrown away.'},
  {title: 'A whole new Aurora', what: 'One evening sky, one button that plays, and far fewer things in the way. Home, titles, search, the player and Settings were all made again.'},
  {title: 'It knows your taste better', what: "Say how a movie was when it ends, and what people like you loved comes first. Can't decide? Help me choose offers one title at a time and says why.", to: 'ai'},
  {on: 'phone', title: 'Fill up for a trip', what: "Away for 2 hours, 5 hours or a week? Aurora puts that much of what you're watching on this phone, and it plays with no internet.", to: 'trip'},
  {on: 'tv', title: "What you've watched, in one list", what: 'Everything you watched, newest first. Take one off, or all of it. Only you see it.', to: 'Watched'},
  {on: 'tv', title: 'Trailers in the picture', what: 'What Aurora suggests plays its trailer after a few seconds, without sound until you turn it on. Settings, Watching turns them off.', to: 'home'},
  {on: 'phone', title: 'The small window goes on', what: 'It keeps playing into the next episode, with subtitles, also after you lock the phone.'},
  {on: 'tv', title: 'The movie as it is', what: '4K, HDR, Dolby Vision, Atmos and DTS go to your TV and sound system untouched. Only what they cannot play is converted.'},
  {on: 'phone', title: 'The movie as it is', what: "A download at Best is the movie's own file, with every language in it, wherever this phone can play it."},
  {title: 'The Calendar fills itself', what: 'What is in your list, the shows you watch, and the sequels of movies you watched, each on the day it comes out. Follow is gone: My List is the one list.', to: 'calendar'},
  {title: 'Watch together with who you ask', what: 'Pick the people, and only they are invited. A code still works for anyone else.'},
  {on: 'phone', title: "What you've watched, in one list", what: 'Everything you watched, newest first. Take one off, or all of it. Only you see it.', to: 'Watched'},
  {on: 'phone', title: 'Continue Watching knows where you are', what: 'A show goes on from the episode you watched last, even when you went back to an older one.'},
  {title: 'Finished episodes stay a little longer', what: 'Two more days, and longer when somebody else is about to reach them.'},
  {title: 'Aurora Wrapped 2026', what: 'Your year in Aurora, told as a story. Here until the year ends.', to: 'Wrapped'},
  {title: 'Choose together, with Aurora', what: 'Everyone says what they feel like, and Aurora picks three titles for the whole room.', to: 'GroupPick'},
  {title: 'Quicker skips and resume', what: 'A movie you come back to and the next episode start faster.'},
  {title: 'Full sound', what: 'Movies with 5.1 sound keep all their channels when your line has room.'},
  {title: 'Children mode', what: 'One press, and every device signed in as you shows only what suits your child.', to: 'settings'},
  {on: 'tv', title: 'Continue watching, fixed', what: 'One card per show, and it always shows the next episode.', to: 'home'},
  {on: 'tv', title: 'Play on the TV from your phone', what: 'Start a movie here from your phone, and steer it from there.'},
  {on: 'phone', title: 'Play on the TV from your phone', what: 'The TV starts it at the same second, and this phone steers it.'},
  {title: 'Watch a series of movies in order', what: 'A movie that belongs to one says so on its page.'},
  {title: 'Hebrew subtitles for everything', what: 'Aurora finds them when a title has none.', to: 'settings'},
  {on: 'tv', title: 'Search in Hebrew, or by voice', what: 'Press the microphone and say what you want to watch.', to: 'search'},
  {on: 'phone', title: 'Search in Hebrew', what: 'Type a title the way you say it, and Aurora finds it.', to: 'search'},
  {title: 'Say what is wrong with a copy', what: 'Wrong language or a bad picture: Aurora looks for a better one.'},
];
const here = (on: 'tv' | 'phone') => (t: Thing) => !t.on || t.on === on;
export const nowFor = (on: 'tv' | 'phone') => NOW.filter(here(on));
export const earlierFor = (on: 'tv' | 'phone') => EARLIER.filter(here(on));
/** A child is not sent to choose with others, and saves nothing. */
export const canTry = (t: {to?: NewsPlace}, kid: boolean) => !!t.to && !(kid && (t.to === 'GroupPick' || t.to === 'YourFace' || t.to === 'trip'));
