// Aurora's own faces, family by family: each family has its own art (`look`: its name in words). A face is known by one emoji,
// which is what a profile stores (an older app shows just that). `colour`: the one it is drawn for.
// `grown`: only for who picks it, so nobody is given it and Children mode does not offer it.
// The pictures come from tools/faces/art; after a change here: node tools/faces/render.js build (only words or moods: lists)
"use strict";
const COLOURS = ["#e05f2c", "#8b7bff", "#2c9fe0", "#38b26c", "#d94f8a", "#e0b52c", "#7a5cd6", "#4ec3c9"];
const [ORANGE, VIOLET, BLUE, GREEN, PINK, YELLOW, PURPLE, TEAL] = COLOURS;
// What somebody feels who looks at a face, whatever its art: every face has exactly one. The picker's order and words.
const MOODS = [
  { id: "happy", says: "Happy" }, { id: "chill", says: "Chill" }, { id: "cozy", says: "Cozy" }, { id: "cheeky", says: "Cheeky" },
  { id: "angry", says: "Angry" }, { id: "dreamy", says: "Dreamy" }, { id: "neon", says: "Neon" }, { id: "movies", says: "Movie night" },
];
const f = (id, name, says, colour, mood) => ({ id, name, says, colour, mood });
const FAMILIES = [
  { style: "clay", look: "Clay", faces: [f("🐼", "panda", "Panda", TEAL, "cozy"), f("🐱", "cat", "Cat", VIOLET, "chill"), f("🐧", "penguin", "Penguin", BLUE, "cozy"), f("🌽", "corn", "Corn", BLUE, "movies")] },
  { style: "paper", look: "Cut paper", faces: [f("🦊", "fox", "Fox", TEAL, "cheeky"), f("🦉", "owl", "Owl", PURPLE, "cozy"), f("🐳", "whale", "Whale", BLUE, "dreamy")] },
  { style: "pixel", look: "Pixel art", faces: [f("👾", "alien", "Alien", PURPLE, "cheeky"), f("🎮", "gamepad", "Gamepad", BLUE, "happy"), f("👻", "ghost", "Ghost", VIOLET, "cozy")] },
  { style: "sticker", look: "Sticker", faces: [f("🍕", "pizza", "Pizza", GREEN, "cheeky"), f("🍩", "donut", "Donut", TEAL, "cozy"), f("☕", "coffee", "Coffee", ORANGE, "angry"), { ...f("🌿", "herb", "Herb", VIOLET, "chill"), grown: true }, f("🥤", "drink", "Large drink", PINK, "movies")] },
  { style: "neon", look: "Neon sign", faces: [f("⚡", "bolt", "Lightning", PURPLE, "neon"), f("🎧", "headphones", "Headphones", PINK, "neon"), f("🕶️", "shades", "Shades", BLUE, "neon"), f("🦩", "flamingo", "Flamingo", TEAL, "neon"), f("🍜", "ramen", "Ramen", GREEN, "neon")] },
  { style: "origami", look: "Origami", faces: [f("🐸", "frog", "Frog", YELLOW, "chill"), f("🦄", "unicorn", "Unicorn", VIOLET, "dreamy"), f("🍁", "leaf", "Maple leaf", TEAL, "chill")] },
  { style: "watercolour", look: "Watercolour", faces: [f("🐶", "dog", "Dog", TEAL, "happy"), f("🌵", "cactus", "Cactus", ORANGE, "happy"), f("🌊", "wave", "Wave", YELLOW, "chill")] },
  { style: "comic", look: "Comic", faces: [f("🚀", "rocket", "Rocket", BLUE, "cheeky"), f("🔥", "fire", "Fire", PURPLE, "cheeky"), f("👑", "crown", "Crown", PINK, "cheeky"), f("🦘", "kangaroo", "Kangaroo", TEAL, "angry")] },
  { style: "oldfilm", look: "Old cartoon", faces: [f("🍿", "popcorn", "Popcorn", ORANGE, "movies"), f("🎬", "clapper", "Clapperboard", YELLOW, "movies"), f("🌙", "moon", "Moon", BLUE, "dreamy"), f("📽️", "projector", "Projector", PURPLE, "movies")] },
  { style: "shapes", look: "Simple shapes", faces: [f("🌈", "rainbow", "Rainbow", BLUE, "chill"), f("💜", "heart", "Heart", YELLOW, "cheeky"), f("🏀", "basketball", "Basketball", TEAL, "cheeky"), f("⚽", "football", "Football", GREEN, "happy")] },
  { style: "felt", look: "Felt", faces: [f("🧸", "teddy", "Teddy", GREEN, "cozy"), f("🎃", "pumpkin", "Pumpkin", PURPLE, "cheeky"), f("🧠", "brain", "Brain", TEAL, "cozy"), f("🐨", "koala", "Koala", ORANGE, "movies")] },
  { style: "spirits", look: "Light spirit", faces: [f("🙂", "wisp", "Wisp", PURPLE, "dreamy"), f("❄️", "snowflake", "Snowflake", BLUE, "dreamy"), f("✨", "stardust", "Stardust", VIOLET, "neon")] },
  { style: "crayon", look: "Crayon", faces: [f("🦖", "dino", "Dinosaur", YELLOW, "happy"), f("🐙", "octopus", "Octopus", TEAL, "happy"), f("🐰", "bunny", "Bunny", GREEN, "happy")] },
  { style: "space", look: "Space poster", faces: [f("🛸", "saucer", "Flying saucer", PURPLE, "happy"), f("🤖", "robot", "Robot", ORANGE, "happy"), f("🧑‍🚀", "astronaut", "Astronaut", VIOLET, "dreamy"), f("🐮", "cow", "Cow", GREEN, "chill")] },
  { style: "tarot", look: "Tarot card", faces: [f("🌞", "sun", "Sun", VIOLET, "angry"), f("🦀", "hermit", "Hermit crab", TEAL, "angry"), f("🐹", "hamster", "Hamster", PINK, "happy"), f("🍪", "cookie", "Cookie", BLUE, "cozy"), f("🐢", "tortoise", "Tortoise", ORANGE, "chill")] },
  { style: "xray", look: "X-ray", faces: [f("🐐", "goat", "Goat", BLUE, "cheeky"), f("🥚", "egg", "Egg", GREEN, "movies"), f("🎁", "gift", "Present", PINK, "cheeky"), f("💀", "skeleton", "Skeleton", PURPLE, "neon")] },
  { style: "blueprint", look: "Blueprint", faces: [f("🦆", "duck", "Duck", BLUE, "chill"), f("🖨️", "printer", "Printer", ORANGE, "angry"), f("☁️", "cloud", "Rain cloud", PURPLE, "dreamy")] },
  { style: "linocut", look: "Linocut", faces: [f("🐑", "sheep", "Black sheep", GREEN, "cheeky"), f("🦝", "raccoon", "Raccoon", YELLOW, "cheeky"), f("🕷️", "spider", "Spider", TEAL, "cozy")] },
  { style: "mosaic", look: "Mosaic", faces: [f("🐦", "pigeon", "Pigeon", ORANGE, "angry"), { ...f("🍇", "grapes", "Grapes", GREEN, "chill"), grown: true }, f("🐭", "mouse", "Mouse", BLUE, "happy")] },
  { style: "balloon", look: "Balloon", faces: [f("🐡", "pufferfish", "Pufferfish", BLUE, "angry"), f("🦔", "hedgehog", "Hedgehog", TEAL, "dreamy"), f("🐘", "elephant", "Elephant", YELLOW, "dreamy"), f("🎂", "cake", "Birthday cake", PINK, "happy")] },
  { style: "toy", look: "Toy model", faces: [f("🔋", "battery", "Battery", PURPLE, "angry"), f("📺", "telly", "Television", TEAL, "movies"), f("🥔", "potato", "Couch potato", GREEN, "movies"), f("🦏", "rhino", "Rhino", YELLOW, "angry"), f("🐝", "bee", "Bee", BLUE, "angry")] },
  { style: "riso", look: "Riso print", faces: [f("🥑", "avocado", "Avocado", ORANGE, "happy"), f("🧅", "onion", "Onion", BLUE, "movies"), f("📼", "cassette", "Cassette", YELLOW, "cheeky"), f("🌶️", "chili", "Chilli", TEAL, "angry")] },
  { style: "embroidery", look: "Embroidery", faces: [f("🧦", "sock", "Odd sock", YELLOW, "cozy"), f("🦥", "sloth", "Sloth", GREEN, "cozy"), { ...f("🍸", "olive", "Olive", PINK, "chill"), grown: true }, f("🐛", "caterpillar", "Caterpillar", BLUE, "cozy")] },
  { style: "woodblock", look: "Woodblock", faces: [f("🐵", "monkey", "Snow monkey", BLUE, "chill"), f("🌋", "volcano", "Volcano", ORANGE, "angry"), f("🌳", "bonsai", "Bonsai", VIOLET, "chill"), f("🐌", "snail", "Snail", PURPLE, "dreamy")] },
  { style: "glow", look: "Night light", faces: [f("🐺", "wolf", "Wolf", VIOLET, "neon"), f("🕺", "disco", "Disco ball", PURPLE, "neon"), f("🎤", "mic", "Microphone", GREEN, "neon")] },
];
const FACES = FAMILIES.flatMap((s) => s.faces);

/** A face for somebody new: one that as few people as possible have (`taken`: the emoji in use). */
const freshFace = (taken = [], random = Math.random) => {
  const count = (id) => taken.reduce((n, t) => n + (t === id ? 1 : 0), 0);
  const anyone = FACES.filter((x) => !x.grown);
  const counts = anyone.map((x) => count(x.id));
  const least = Math.min(...counts);
  const free = anyone.filter((_, i) => counts[i] === least);
  return free[Math.floor(random() * free.length)];
};

module.exports = { FAMILIES, FACES, MOODS, COLOURS, freshFace };
