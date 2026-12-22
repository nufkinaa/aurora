// The invented catalogue behind the /install page's screenshots: films and
// series with made-up names, synopses and people, in the shape Cinemeta
// answers in (the same module shape as tools/webperf/catalogue.js, so
// that harness's way of answering the server's lookups works with it).
// Nothing here is a real title. Deterministic.
"use strict";

const FILMS = [
  ["The Lantern Keeper", "Every light waits for someone.", ["Drama", "Mystery"], "On a storm-beaten island, the last lighthouse keeper finds a logbook that predicts tomorrow's shipwrecks — and one of them is her own.",
    { scene: "sea", tone: "storm", shore: 0.45, water: 0.86, clouds: 1, beams: [[0.70, 0.31, 3.02]], things: [["islet", 0.72, 0.565, 0.12], ["lighthouse", 0.70, 0.555, 0.28]], lamps: [[0.70, 0.312, 0.012]], face: "roman" }],
  ["Northbound", "", ["Adventure", "Drama"], "Two estranged brothers drive their father's old truck to the top of the map, carrying his ashes and every argument they never finished.",
    { scene: "peaks", tone: "ice", tall: 1.5, valley: 0.75, sun: [0.80, 0.10, 0], snow: 0.8, clouds: 0.45, haze: 0.8, things: [["truck", 0.47, 0.80, 0.05]], lamps: [[0.496, 0.782, 0.007, [255, 236, 200]]], face: "tight" }],
  ["Salt & Ember", "", ["Romance", "Drama"], "A pastry chef and a glassblower share a crumbling seaside workshop for one summer, and neither of them wants the lease to end.",
    { scene: "sea", tone: "rose", sun: [0.36, 0.006, 0.030], clouds: 0.65, shore: 0.35, water: 0.84, things: [["islet", 0.74, 0.60, 0.12], ["cabin", 0.73, 0.592, 0.11]], lamps: [[0.715, 0.570, 0.010]], face: "italic", longest: 8 }],
  ["The Quiet Meridian", "", ["Sci-Fi", "Thriller"], "When every clock on Earth stops for exactly one minute, a navigator on a research ship is the only person who remembers what happened in it.",
    { scene: "sea", tone: "night", sun: [0.60, 0.46, 0.022], stars: 0.8, clouds: 0.45, things: [["ferry", 0.42, 0.572, 0.075]], lamps: [[0.418, 0.545, 0.006]], face: "light" }],
  ["Iron Coast", "", ["Action", "Thriller"], "A retired harbour pilot is pulled back for one last night run through a strait no one else will sail.",
    { scene: "sea", tone: "storm", shore: 1.5, water: 0.62, valley: 0.5, clouds: 0.95, haze: 1.1, things: [["boat", 0.40, 0.76, 0.10]], face: "impact", longest: 5 }],
  ["Paper Moons", "", ["Comedy", "Family"], "A small-town printer accidentally publishes a fake moon landing in the local paper — and the whole town decides to believe it.",
    { scene: "hills", tone: "violet", sun: [0.66, 0.50, 0.085], stars: 1.2, clouds: 0.25, things: [["cabin", 0.38, 0.665, 0.05], ["cabin", 0.45, 0.66, 0.04], ["steeple", 0.415, 0.66, 0.09], ["person", 0.60, 0.76, 0.12]], lamps: [[0.374, 0.655, 0.005], [0.452, 0.652, 0.004]], face: "round", name_at: "top" }],
  ["Kestrel", "", ["Thriller", "Crime"], "A wildlife photographer's long lens catches something on a cliff that a very careful man wanted no one to see.",
    { scene: "peaks", tone: "mist", tall: 1.4, valley: 0.4, clouds: 0.6, haze: 1.5, snow: 0, sun: [0.32, 0.30, 0.03], things: [["bird", 0.60, 0.44, 0.17]], face: "wide", ink: [24, 28, 36], name_at: "top" }],
  ["The Long Signal", "", ["Sci-Fi", "Drama"], "A radio astronomer receives a message that repeats her mother's voice, recorded forty years before she was born.",
    { scene: "hills", tone: "night", tall: 0.6, stars: 1.6, clouds: 0.15, sun: [0.2, 0.05, 0], things: [["dish", 0.70, 0.66, 0.30, 0.15], ["dish", 0.90, 0.60, 0.12, 0.4], ["person", 0.52, 0.74, 0.10]], lamps: [[0.70, 0.37, 0.004, [255, 90, 80]]], face: "light" }],
  ["Wildfire Season", "", ["Drama", "Action"], "One summer, one ridge, and a crew of smokejumpers who have to decide what is worth saving.",
    { scene: "forest", tone: "fire", haze: 1.2, clouds: 0.8, sun: [0.55, 0.05, 0], things: [["person", 0.46, 0.90, 0.15], ["person", 0.52, 0.915, 0.16], ["person", 0.575, 0.90, 0.145]], face: "impact" }],
  ["Copper Sky", "", ["Adventure", "Sci-Fi"], "The first family to farm on a terraformed moon discovers the soil has opinions.",
    { scene: "planet", tone: "copper", clouds: 0.35, stars: 0.35, sun: [0.20, 0.06, 0], worlds: [[0.70, 0.27, 0.135, "rose", -0.8]], ground: "dunes", tall: 0.9, things: [["dome", 0.60, 0.655, 0.055, 0.25], ["dome", 0.69, 0.635, 0.035, 0.4], ["person", 0.47, 0.80, 0.13]], face: "wide" }],
  ["The Last Ferry", "", ["Drama", "Romance"], "Strangers on the final crossing of a ferry line that closes at midnight tell each other the truth, because none of them will meet again.",
    { scene: "city", tone: "night", horizon: 0.60, sun: [0.7, 0.62, 0.016], clouds: 0.4, things: [["ferry", 0.56, 0.675, 0.10]], lamps: [[0.52, 0.638, 0.004], [0.555, 0.638, 0.004], [0.59, 0.638, 0.004]], face: "book" }],
  ["Hollow Pines", "", ["Horror", "Mystery"], "A forest ranger counts the trees in her valley every year. This year there is one more.",
    { scene: "forest", tone: "teal", lamp: [0.5, 0.74], things: [["person", 0.5, 0.90, 0.15]], face: "news" }],
  ["The Winter Archive", "", ["Mystery", "Drama"], "A librarian cataloguing a dead novelist's papers finds the drafts of a book about her own life.",
    { scene: "hills", tone: "ice", clouds: 0.8, haze: 1.6, things: [["tree", 0.30, 0.74, 0.30], ["cabin", 0.62, 0.68, 0.11], ["keeper", 0.47, 0.80, 0.14]], lamps: [[0.612, 0.655, 0.009]], face: "roman", ink: [28, 36, 52], name_at: "top" }],
  ["Silver Line", "", ["Thriller", "Action"], "A night train, a stolen ledger and seven passengers who all bought the same seat.",
    { scene: "peaks", tone: "night", tall: 1.1, stars: 1, clouds: 0.3, snow: 0.7, sun: [0.7, 0.55, 0.014], things: [["train", 0.44, 0.80, 0.036]], lamps: [[0.35, 0.782, 0.004], [0.38, 0.782, 0.004], [0.41, 0.782, 0.004], [0.44, 0.782, 0.004], [0.47, 0.782, 0.004], [0.50, 0.782, 0.004], [0.566, 0.79, 0.010, [255, 240, 214]]], squeeze: 1, face: "tight" }],
  ["Velvet Hour", "", ["Romance", "Comedy"], "A jazz pianist with stage fright agrees to play one secret concert a week for an audience of one.",
    { scene: "city", tone: "rose", horizon: 0.80, wet: true, clouds: 0.6, sun: [0.62, 0.10, 0.03], things: [["bust", 0.64, 0.98, 0.52]], face: "italic", longest: 6 }],
  ["Ashfall", "", ["Action", "Adventure"], "When the mountain wakes, a geologist and her estranged daughter have six hours to reach the last helicopter out.",
    { scene: "peaks", tone: "fire", tall: 1.3, valley: 0.7, snow: 0, clouds: 1, haze: 1.1, sun: [0.42, 0.16, 0], things: [["person", 0.62, 0.84, 0.11], ["person", 0.645, 0.842, 0.09]], face: "impact" }],
  ["The Orchard Thief", "", ["Comedy", "Crime"], "Someone is stealing the prize apples of a sleepy valley, and the retired detective on the case has never been happier.",
    { scene: "hills", tone: "gold", sun: [0.36, 0.06, 0.024], clouds: 0.5, things: [["tree", 0.62, 0.72, 0.30], ["tree", 0.80, 0.68, 0.20, 0.25], ["tree", 0.90, 0.66, 0.15, 0.4], ["person", 0.52, 0.76, 0.11]], face: "round", longest: 11 }],
  ["Starlight Motel", "", ["Drama", "Comedy"], "Guests of a desert motel at the end of Route 9 have one thing in common: they all checked in to leave something behind.",
    { scene: "dunes", tone: "violet", stars: 1.8, clouds: 0.2, tall: 0.5, sun: [0.3, 0.04, 0], things: [["cabin", 0.66, 0.67, 0.07], ["cabin", 0.72, 0.67, 0.06], ["truck", 0.57, 0.685, 0.035]], lamps: [[0.655, 0.652, 0.008, [255, 96, 130]], [0.72, 0.655, 0.006], [0.592, 0.678, 0.004]], face: "script", longest: 9 }],
  ["Cold Water Rising", "", ["Thriller", "Drama"], "A diver searching a flooded village for a lost bell finds the town still keeping its secrets underwater.",
    { scene: "sea", tone: "teal", shore: 0.9, water: 0.80, clouds: 0.8, haze: 1.5, things: [["steeple", 0.64, 0.665, 0.20]], face: "news", longest: 6 }],
  ["Sundown Express", "", ["Action", "Comedy"], "A courier with a broken speedometer has until sunset to cross three borders with a cake that must not melt.",
    { scene: "dunes", tone: "gold", sun: [0.60, 0.10, 0.055], clouds: 0.45, things: [["truck", 0.42, 0.74, 0.055]], face: "tight", longest: 8 }],
  ["Little Comet", "", ["Animation", "Family"], "A small comet who is afraid of the dark sets out to find the brightest star in the sky — and ends up lighting the way for everyone else.",
    { scene: "hills", tone: "violet", stars: 2.4, clouds: 0, tall: 0.8, sun: [0.3, 0.02, 0], beams: [[0.60, 0.30, -0.62, [186, 210, 255], 0.75, 0.05]], things: [["person", 0.40, 0.72, 0.08]], lamps: [[0.60, 0.30, 0.014, [214, 230, 255]]], face: "round", longest: 7 }],
  ["Ember Road", "", ["Drama", "Crime"], "A mechanic in a town of one road learns that every car she fixes has passed through the same night.",
    { scene: "forest", tone: "fire", rows: 4, haze: 0.9, clouds: 0.5, things: [["truck", 0.5, 0.90, 0.075]], lamps: [[0.488, 0.875, 0.011, [255, 226, 170]], [0.512, 0.875, 0.011, [255, 226, 170]]], face: "wide" }],
  ["Moth & Flame", "", ["Romance", "Fantasy"], "A lamplighter falls for a girl who only appears in the moment a flame is lit.",
    { scene: "forest", tone: "violet", lamp: [0.535, 0.80], clouds: 0.4, stars: 0.8, things: [["keeper", 0.47, 0.92, 0.17], ["keeper", 0.60, 0.92, 0.16]], face: "book", longest: 8 }],
  ["Distant Shores", "", ["Adventure", "Documentary"], "Four sailors attempt the oldest trade route on the ocean in a boat built from memory.",
    { scene: "sea", tone: "gold", sun: [0.66, 0.006, 0.036], clouds: 0.7, things: [["boat", 0.44, 0.615, 0.14]], face: "deco", longest: 7 }],
  ["The Cartographer", "", ["Fantasy", "Adventure"], "A mapmaker discovers that whatever she draws becomes real — and someone has been erasing her maps.",
    { scene: "peaks", tone: "violet", tall: 1.6, valley: 0.7, clouds: 0.5, stars: 0.6, snow: 0.6, sun: [0.60, 0.12, 0.02], things: [["keeper", 0.44, 0.86, 0.15]], face: "roman" }],
  ["Meridian Park", "", ["Comedy", "Drama"], "The residents of a city park — the chess players, the dog walkers, the pigeon lady — band together to stop it becoming a parking lot.",
    { scene: "city", tone: "gold", horizon: 0.70, wet: true, haze: 1.3, sun: [0.42, 0.14, 0.026], things: [["tree", 0.74, 0.80, 0.42]], face: "round", longest: 8 }],
  ["Glass Mountain", "", ["Drama", "Adventure"], "A climber returns to the peak that took her partner, guided by the notes he left in every camp.",
    { scene: "peaks", tone: "ice", tall: 1.7, valley: 0.62, snow: 0.75, haze: 0.9, clouds: 0.35, sun: [0.86, 0.26, 0], things: [["person", 0.36, 0.86, 0.06]], face: "light" }],
  ["Harvest Moon", "", ["Family", "Drama"], "Three generations of a farming family gather for one last harvest before the land is sold.",
    { scene: "hills", tone: "dusk", sun: [0.62, 0.22, 0.075], clouds: 0.3, stars: 0.3, things: [["tree", 0.36, 0.72, 0.34], ["cabin", 0.76, 0.665, 0.07]], lamps: [[0.753, 0.652, 0.006]], face: "sitka", longest: 7 }],
  ["Night Orchard", "", ["Mystery", "Horror"], "The trees in the old orchard bloom only at night, and the children of the village have started to follow them.",
    { scene: "hills", tone: "emerald", stars: 0.8, clouds: 0.4, sun: [0.52, 0.32, 0.026], things: [["tree", 0.24, 0.78, 0.50], ["tree", 0.76, 0.76, 0.46], ["tree", 0.88, 0.68, 0.22, 0.3], ["person", 0.52, 0.80, 0.09]], squeeze: 1, face: "news", longest: 7 }],
  ["Blue Hour", "", ["Drama", "Romance"], "Two night-shift nurses share twenty minutes of dawn on a hospital roof every morning for a year.",
    { scene: "city", tone: "dusk", horizon: 0.80, clouds: 0.7, wet: true, sun: [0.30, 0.10, 0], things: [["bust", 0.52, 1.02, 0.40], ["bust", 0.70, 1.02, 0.37]], face: "italic", longest: 5 }],
  ["The Gilded Compass", "", ["Adventure", "Family"], "Twins inherit a compass that points not north but to whatever its holder has lost.",
    { scene: "peaks", tone: "gold", tall: 1.2, valley: 0.7, clouds: 0.7, snow: 0, sun: [0.58, 0.08, 0.024], things: [["person", 0.42, 0.82, 0.10], ["person", 0.455, 0.822, 0.095]], face: "deco", longest: 10 }],
  ["Low Tide Kings", "", ["Comedy", "Crime"], "Three retired fishermen plan the heist of their lives: the town's sandcastle trophy.",
    { scene: "sea", tone: "copper", sun: [0.60, 0.010, 0.038], clouds: 0.6, bank: 0.84, things: [["person", 0.40, 0.855, 0.17], ["person", 0.46, 0.86, 0.18], ["person", 0.515, 0.86, 0.165]], face: "script", longest: 8 }],
  ["Echo Valley", "", ["Thriller", "Mystery"], "In a valley where every sound returns, a sheriff hears a confession that no one has spoken yet.",
    { scene: "peaks", tone: "copper", tall: 1.9, valley: 0.9, clouds: 0.35, snow: 0, haze: 1.2, sun: [0.40, 0.10, 0], things: [["person", 0.56, 0.84, 0.10]], face: "wide" }],
  ["A Field of Static", "", ["Sci-Fi", "Horror"], "A farmer's television begins broadcasting the view from inside the barn.",
    { scene: "hills", tone: "storm", tall: 0.4, clouds: 1, haze: 1.2, things: [["cabin", 0.66, 0.655, 0.16], ["person", 0.42, 0.78, 0.15]], lamps: [[0.645, 0.62, 0.014, [150, 200, 255]]], face: "tight" }],
  ["Saltwater Kids", "", ["Family", "Adventure"], "A summer of rock pools, a stolen rowboat and a map to an island that only appears at low tide.",
    { scene: "sea", tone: "ice", shore: 0.8, water: 0.80, clouds: 0.6, sun: [0.34, 0.24, 0], things: [["boat", 0.60, 0.72, 0.09], ["person", 0.40, 0.865, 0.13], ["person", 0.43, 0.866, 0.105]], bank: 0.85, face: "round", longest: 9, ink: [22, 42, 66], name_at: "top" }],
  ["The Beacon", "", ["Thriller", "Sci-Fi"], "A rescue crew answers a distress call from a ship that sank a century ago.",
    { scene: "sea", tone: "teal", clouds: 0.9, chop: 1.9, beams: [[0.62, 0.50, 3.35, [220, 246, 240], 0.55, 0.06]], things: [["ferry", 0.60, 0.605, 0.13]], lamps: [[0.62, 0.50, 0.012, [226, 250, 246]]], face: "wide" }],
  ["Iron Meadow", "", ["Drama", "Action"], "A champion ploughing horse and the girl who refuses to let him be sold.",
    { scene: "hills", tone: "mist", haze: 1.7, clouds: 0.7, things: [["tree", 0.64, 0.74, 0.42], ["person", 0.44, 0.79, 0.14]], face: "roman", ink: [30, 36, 38], name_at: "top" }],
  ["The Midnight Atlas", "", ["Fantasy", "Mystery"], "Every night at twelve, the streets of an old city rearrange themselves — and one cab driver can see how.",
    { scene: "city", tone: "violet", horizon: 0.66, stars: 0.8, sun: [0.36, 0.60, 0.030], clouds: 0.4, face: "deco", longest: 12 }],
  ["Paper Lanterns", "", ["Romance", "Drama"], "Over one festival night, a lantern maker and a stranger send up a hundred wishes and keep one.",
    { scene: "sea", tone: "violet", shore: 0.6, water: 0.80, stars: 0.5, clouds: 0.3, sun: [0.5, 0.02, 0], lamps: [[0.42, 0.40, 0.014, [255, 176, 96]], [0.58, 0.30, 0.012, [255, 176, 96]], [0.66, 0.44, 0.010, [255, 186, 110]], [0.50, 0.20, 0.009, [255, 186, 110]], [0.34, 0.27, 0.008, [255, 186, 110]], [0.73, 0.22, 0.008, [255, 186, 110]], [0.47, 0.49, 0.006, [255, 196, 120]], [0.79, 0.37, 0.007, [255, 196, 120]], [0.27, 0.45, 0.006, [255, 196, 120]], [0.61, 0.12, 0.006, [255, 196, 120]]], things: [["keeper", 0.53, 0.875, 0.15], ["person", 0.57, 0.875, 0.16]], bank: 0.86, face: "book", longest: 8 }],
  ["Wild Atlas", "", ["Documentary", "Adventure"], "A year-long journey along the great migration routes of the north, told by the animals that walk them.",
    { scene: "peaks", tone: "gold", tall: 1.3, water: 0.70, valley: 0.8, clouds: 0.5, snow: 0.6, sun: [0.32, 0.10, 0], things: [["bird", 0.60, 0.30, 0.050], ["bird", 0.65, 0.27, 0.042], ["bird", 0.70, 0.25, 0.036], ["bird", 0.64, 0.33, 0.040], ["bird", 0.69, 0.35, 0.034]], face: "light" }],
  ["The Summit Hotel", "", ["Comedy", "Mystery"], "Snowed in at a mountain hotel, eleven guests discover they have all been invited by the same person — who is not there.",
    { scene: "peaks", tone: "dusk", tall: 1.8, valley: 0.45, snow: 0.85, clouds: 0.4, stars: 0.5, sun: [0.74, 0.08, 0], things: [["cabin", 0.44, 0.74, 0.10], ["cabin", 0.50, 0.745, 0.07]], lamps: [[0.425, 0.715, 0.006], [0.452, 0.715, 0.006], [0.497, 0.725, 0.005]], face: "roman", longest: 10 }],
  ["Silent Tide", "", ["Thriller", "Drama"], "A coastguard officer has one night to find the boat that keeps appearing on her radar and nowhere else.",
    { scene: "sea", tone: "mist", clouds: 0.8, chop: 0.7, sun: [0.60, 0.30, 0.028], things: [["boat", 0.42, 0.66, 0.15, 0.12]], face: "light", ink: [26, 34, 42], name_at: "top" }],
];

const SERIES = [
  ["Glass Harbour", "", ["Drama", "Crime"], "In a harbour town where everyone knows everyone, a detective returns home to investigate the one crime no one will talk about.",
    { scene: "sea", tone: "dusk", shore: 1.35, water: 0.70, valley: 0.85, clouds: 0.6, snow: 0.15, sun: [0.58, 0.004, 0.030], things: [["boat", 0.70, 0.72, 0.13], ["boat", 0.86, 0.64, 0.06, 0.2]], lamps: [[0.705, 0.688, 0.006]], face: "roman", longest: 8 }],
  ["Halcyon Drift", "", ["Sci-Fi", "Drama"], "The crew of a slow generation ship are the grandchildren of the people who launched it — and the first to wonder where it is going.",
    { scene: "planet", tone: "violet", space: true, stars: 2.4, clouds: 0, sun: [0.2, 0.6, 0], worlds: [[0.70, 0.74, 0.33], [0.40, 0.24, 0.034, "ice"]], face: "wide" }],
  ["After the Tide", "", ["Mystery", "Drama"], "When a storm surge uncovers a buried village, a family of archaeologists finds their own name on the oldest gravestone.",
    { scene: "sea", tone: "rose", shore: 0.5, water: 0.80, clouds: 0.7, sun: [0.40, 0.06, 0.018], bank: 0.86, things: [["steeple", 0.66, 0.66, 0.22], ["person", 0.44, 0.875, 0.13], ["person", 0.475, 0.876, 0.125]], face: "book", longest: 9 }],
  ["The Atlas Files", "", ["Thriller", "Crime"], "An analyst at a map agency discovers that the empty spaces on official maps are not empty.",
    { scene: "city", tone: "teal", horizon: 0.82, haze: 1.3, clouds: 0.7, sun: [0.36, 0.12, 0], things: [["bust", 0.62, 1.0, 0.58]], face: "tight", longest: 9 }],
  ["Fault Lines", "", ["Drama", "Thriller"], "A seismologist, a mayor and a reporter race the clock in a city that is sure the big one will never come.",
    { scene: "city", tone: "copper", horizon: 0.64, haze: 1.5, clouds: 0.8, sun: [0.58, 0.12, 0.034], face: "impact", longest: 5 }],
  ["Second Shift", "", ["Comedy"], "The night staff of a 24-hour supermarket run the most chaotic, loyal and oddly heroic small business in town.",
    { scene: "city", tone: "rose", horizon: 0.72, haze: 1.0, clouds: 0.5, sun: [0.34, 0.26, 0.022], things: [["person", 0.55, 0.94, 0.24], ["person", 0.62, 0.95, 0.235], ["person", 0.69, 0.94, 0.25]], face: "script", longest: 7 }],
  ["Brightwater", "", ["Drama", "Family"], "A widowed father moves his three children to the lake house where he grew up — and the lake remembers him.",
    { scene: "peaks", tone: "dusk", tall: 1.25, water: 0.74, valley: 0.8, snow: 0.5, clouds: 0.5, sun: [0.40, 0.06, 0], things: [["islet", 0.71, 0.665, 0.085], ["cabin", 0.70, 0.66, 0.075]], lamps: [[0.692, 0.644, 0.007]], face: "sitka" }],
  ["Signal & Noise", "", ["Sci-Fi", "Thriller"], "A podcast about unexplained radio broadcasts gets an answer from its listeners' future.",
    { scene: "hills", tone: "emerald", stars: 1.4, clouds: 0.3, tall: 0.6, sun: [0.7, 0.04, 0], things: [["dish", 0.36, 0.68, 0.24], ["dish", 0.52, 0.63, 0.13, 0.2], ["dish", 0.62, 0.61, 0.08, 0.35]], lamps: [[0.36, 0.445, 0.004, [255, 90, 80]]], face: "news", longest: 8 }],
  ["Marrow Island", "", ["Mystery", "Horror"], "Every resident of a tiny island receives the same anonymous letter on the same morning.",
    { scene: "sea", tone: "night", shore: 0.9, valley: -0.5, water: 0.78, sun: [0.38, 0.44, 0.026], stars: 0.7, clouds: 0.6, bank: 0.86, things: [["person", 0.58, 0.875, 0.15]], face: "news", longest: 6 }],
  ["Orbit Nine", "", ["Sci-Fi", "Comedy"], "Life aboard the least glamorous space station in the system, where the mail is late and the oxygen bill is due.",
    { scene: "planet", tone: "ice", space: true, stars: 2, clouds: 0, sun: [0.2, 0.5, 0], worlds: [[0.66, 0.46, 0.17, "copper", -0.7, true, true], [0.30, 0.70, 0.030, "ice"]], face: "round" }],
  ["The Quiet Hours", "", ["Drama"], "Late-night radio host Iris answers the calls of a sleepless city, one voice at a time.",
    { scene: "city", tone: "night", horizon: 0.80, clouds: 0.4, wet: true, sun: [0.30, 0.66, 0.018], things: [["bust", 0.62, 1.03, 0.50]], face: "light", longest: 9 }],
  ["Copperhead County", "", ["Crime", "Drama"], "A new sheriff in a county that has buried three of them in ten years.",
    { scene: "dunes", tone: "fire", tall: 0.7, clouds: 0.7, sun: [0.66, 0.05, 0.030], things: [["truck", 0.45, 0.72, 0.05], ["person", 0.52, 0.735, 0.085]], lamps: [[0.473, 0.707, 0.006]], face: "impact", longest: 10 }],
  ["Blue Meridian", "", ["Adventure", "Documentary"], "A crew sails around the world along a single line of longitude, meeting everyone who lives on it.",
    { scene: "sea", tone: "ice", clouds: 0.6, sun: [0.70, 0.30, 0.018], things: [["boat", 0.46, 0.625, 0.15]], face: "wide", longest: 8, ink: [18, 40, 70], name_at: "top" }],
  ["Hollowgate", "", ["Fantasy", "Adventure"], "Behind a door in a boarding school's oldest wall lies a city that has been waiting for its students to come back.",
    { scene: "forest", tone: "emerald", lamp: [0.5, 0.70], clouds: 0.4, things: [["steeple", 0.5, 0.84, 0.26], ["person", 0.44, 0.93, 0.13]], face: "roman" }],
  ["Kingsbridge", "", ["Drama", "Crime"], "Three families, one bridge and the decades-old toll that none of them ever stopped paying.",
    { scene: "city", tone: "dusk", horizon: 0.58, haze: 1.2, clouds: 0.6, sun: [0.46, 0.08, 0.020], things: [["boat", 0.66, 0.74, 0.09]], face: "deco" }],
  ["Long Night", "", ["Thriller", "Mystery"], "In a northern town where the sun doesn't rise for weeks, a disappearance turns neighbours into suspects.",
    { scene: "peaks", tone: "night", tall: 1.2, snow: 0.95, stars: 1.6, clouds: 0.1, haze: 0.8, valley: 0.8, sun: [0.3, 0.40, 0], things: [["cabin", 0.62, 0.735, 0.07], ["cabin", 0.70, 0.72, 0.05]], lamps: [[0.613, 0.72, 0.007], [0.696, 0.708, 0.005]], face: "tight", longest: 5 }],
  ["Starfall Protocol", "", ["Sci-Fi", "Action"], "When debris from a secret satellite falls on a small town, everyone in it becomes a person of interest.",
    { scene: "peaks", tone: "teal", tall: 1.0, stars: 2, clouds: 0.1, snow: 0.3, sun: [0.7, 0.04, 0], beams: [[0.42, 0.46, -0.85, [255, 206, 150], 0.7, 0.035]], things: [["person", 0.60, 0.82, 0.12]], lamps: [[0.42, 0.46, 0.012, [255, 214, 160]]], face: "wide", longest: 8 }],
  ["River of Glass", "", ["Drama", "Mystery"], "A river guide in the marshes searches for her missing sister among people who know the water better than the law.",
    { scene: "peaks", tone: "emerald", tall: 1.1, water: 0.66, valley: 0.9, clouds: 0.5, snow: 0, haze: 1.3, sun: [0.52, 0.14, 0.020], things: [["boat", 0.44, 0.76, 0.06]], face: "italic", longest: 8 }],
  ["Northern Lights", "", ["Romance", "Drama"], "A tour guide in the far north falls for the one guest who came to see the aurora and refuses to look up.",
    { scene: "peaks", tone: "night", tall: 1.25, water: 0.72, valley: 0.8, snow: 0.95, stars: 1.6, clouds: 0, aurora: true, haze: 0.7, sun: [0.34, 0.45, 0], bank: 0.86, things: [["islet", 0.73, 0.665, 0.07], ["cabin", 0.72, 0.66, 0.06], ["person", 0.46, 0.875, 0.14]], lamps: [[0.714, 0.647, 0.006]], face: "light", longest: 8 }],
  ["The Night Kitchen", "", ["Comedy", "Drama"], "A restaurant that only opens after midnight, and the regulars who would be lost without it.",
    { scene: "city", tone: "copper", horizon: 0.76, haze: 0.9, clouds: 0.3, sun: [0.7, 0.4, 0], things: [["bust", 0.40, 1.03, 0.46]], face: "script", longest: 9 }],
  ["Wolf Creek Rangers", "", ["Adventure", "Family"], "Teenage volunteers in a national park learn that the wilderness keeps its own rules.",
    { scene: "forest", tone: "gold", haze: 1.1, clouds: 0.5, sun: [0.52, 0.10, 0.024], things: [["person", 0.45, 0.91, 0.14], ["person", 0.495, 0.915, 0.15], ["person", 0.545, 0.91, 0.135]], face: "sitka", longest: 10 }],
  ["Parallel Avenue", "", ["Sci-Fi", "Mystery"], "Every resident of one city street has a double living on an identical street, and one of them has crossed over.",
    { scene: "city", tone: "mist", horizon: 0.70, haze: 1.5, clouds: 0.8, sun: [0.5, 0.2, 0], things: [["person", 0.47, 0.92, 0.22], ["person", 0.53, 0.92, 0.22]], face: "news", longest: 8, ink: [26, 32, 40], name_at: "top" }],
];

const GENRES = ["Drama", "Crime", "Action", "Comedy", "Adventure", "Thriller", "Sci-Fi", "Romance", "Mystery", "Animation", "Fantasy", "Family", "Horror", "Documentary"];
const NAMES = ["Mara Ellison", "Jonah Vale", "Priya Anand", "Tomas Reyes", "Lena Fischer", "Odin Marsh", "Sofia Lund", "Caleb Stone", "Noor Haddad", "Ezra Finch", "Ines Duarte", "Felix Brandt", "Ada Okafor", "Rafe Kerr", "Yara Solberg", "Milo Ivers"];

const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const build = () => {
  const out = { movie: [], series: [] };
  for (const [ti, [type, list]] of [["movie", FILMS], ["series", SERIES]].entries()) {
    const r = rng(311 + ti);
    list.forEach(([name, tagline, genres, description, art], i) => {
      const n = ti * 100 + i;
      const id = `tt7${String(200000 + n).padStart(6, "0")}`;
      const year = 2026 - Math.floor(r() * r() * 14) - (i < 6 ? 0 : 1);
      out[type].push({
        id,
        type,
        name,
        tagline,
        releaseInfo: type === "series" ? `${year}-` : String(year),
        poster: `https://images.metahub.space/poster/small/${id}/img`,
        background: `https://images.metahub.space/background/medium/${id}/img`,
        description,
        imdbRating: (6.6 + r() * 2.6).toFixed(1),
        genres,
        runtime: type === "movie" ? `${92 + Math.floor(r() * 50)} min` : `${38 + Math.floor(r() * 22)} min`,
        cast: [0, 1, 2, 3].map((k) => NAMES[(n * 3 + k * 5) % NAMES.length]),
        director: [NAMES[(n + 7) % NAMES.length]],
        art,
      });
    });
  }
  return out;
};

const CATALOGUE = build();
const byId = new Map([...CATALOGUE.movie, ...CATALOGUE.series].map((m) => [m.id, m]));

const EPISODES = ["The Crossing", "Low Water", "What the Map Forgot", "A Light in the Window", "Undercurrent", "Old Friends", "The Long Way Round", "Home Again"];
const videos = (m) => {
  const out = [];
  const year = parseInt(m.releaseInfo, 10) || 2022;
  for (let s = 1; s <= 2; s++) {
    for (let e = 1; e <= 8; e++) {
      out.push({
        id: `${m.id}:${s}:${e}`,
        season: s,
        episode: e,
        name: EPISODES[(e - 1 + s) % EPISODES.length],
        overview: "Old loyalties are tested when a stranger arrives with a story nobody wants to believe.",
        released: new Date(Date.UTC(Math.min(year + s - 1, 2026), 1, e * 3)).toISOString(),
        thumbnail: `https://episodes.metahub.space/${m.id}/${s}/${e}/w780.jpg`,
      });
    }
  }
  return out;
};
const meta = (type, id) => {
  const m = byId.get(id);
  if (!m || m.type !== type) return null;
  return { ...m, ...(type === "series" ? { videos: videos(m) } : {}) };
};

const page = (type, catalogId, { genre = "", skip = 0, search = "" } = {}) => {
  let list = CATALOGUE[type] || [];
  if (search) {
    const q = search.toLowerCase();
    return list.filter((m) => m.name.toLowerCase().includes(q)).slice(0, 30);
  }
  if (catalogId === "year") list = list.filter((m) => String(parseInt(m.releaseInfo, 10)) === String(genre));
  else if (genre) list = list.filter((m) => m.genres.includes(genre));
  if (catalogId === "imdbRating") list = [...list].sort((a, b) => parseFloat(b.imdbRating) - parseFloat(a.imdbRating));
  return list.slice(skip, skip + 50);
};

const discoverSeed = () => {
  const item = (m, type) => ({
    type: type === "series" ? "show" : "movie",
    title: m.name,
    year: parseInt(m.releaseInfo, 10),
    poster: m.poster,
    backdrop: m.background,
    synopsis: m.description.slice(0, 400),
    rating: parseFloat(m.imdbRating),
    genres: m.genres,
    imdbId: m.id,
  });
  return {
    fetchedAt: Date.now(),
    v: 3,
    movies: CATALOGUE.movie.map((m) => item(m, "movie")),
    shows: CATALOGUE.series.map((m) => item(m, "series")),
  };
};

// For paint.py: every title and how its picture is painted.
const artList = () => [...CATALOGUE.movie, ...CATALOGUE.series].map((m) => ({ id: m.id, name: m.name, kind: m.type, art: m.art }));

module.exports = { CATALOGUE, GENRES, meta, page, discoverSeed, byId, artList };
