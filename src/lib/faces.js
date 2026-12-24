// Aurora's own faces, family by family: each family has its own art (`look`: its name in words). A face is known by one emoji,
// which is what a profile stores (an older app shows just that). `colour`: the one it is drawn for.
// `grown`: only for who picks it, so nobody is given it and Children mode does not offer it.
// The pictures come from tools/faces/art; after a change here: node tools/faces/render.js build
"use strict";
const COLOURS = ["#e05f2c", "#8b7bff", "#2c9fe0", "#38b26c", "#d94f8a", "#e0b52c", "#7a5cd6", "#4ec3c9"];
const [ORANGE, VIOLET, BLUE, GREEN, PINK, YELLOW, PURPLE, TEAL] = COLOURS;
const f = (id, name, says, colour) => ({ id, name, says, colour });
const FAMILIES = [
  { style: "clay", look: "Clay", faces: [f("🐼", "panda", "Panda", TEAL), f("🐱", "cat", "Cat", VIOLET), f("🐧", "penguin", "Penguin", BLUE)] },
  { style: "paper", look: "Cut paper", faces: [f("🦊", "fox", "Fox", TEAL), f("🦉", "owl", "Owl", PURPLE), f("🐳", "whale", "Whale", BLUE)] },
  { style: "pixel", look: "Pixel art", faces: [f("👾", "alien", "Alien", PURPLE), f("🎮", "gamepad", "Gamepad", BLUE), f("👻", "ghost", "Ghost", VIOLET)] },
  { style: "sticker", look: "Sticker", faces: [f("🍕", "pizza", "Pizza", GREEN), f("🍩", "donut", "Donut", TEAL), f("☕", "coffee", "Coffee", ORANGE), { ...f("🌿", "herb", "Herb", VIOLET), grown: true }] },
  { style: "neon", look: "Neon sign", faces: [f("⚡", "bolt", "Lightning", PURPLE), f("🎧", "headphones", "Headphones", PINK), f("🕶️", "shades", "Shades", BLUE)] },
  { style: "origami", look: "Origami", faces: [f("🐸", "frog", "Frog", YELLOW), f("🦄", "unicorn", "Unicorn", VIOLET), f("🍁", "leaf", "Maple leaf", TEAL)] },
  { style: "watercolour", look: "Watercolour", faces: [f("🐶", "dog", "Dog", TEAL), f("🌵", "cactus", "Cactus", ORANGE), f("🌊", "wave", "Wave", YELLOW)] },
  { style: "comic", look: "Comic", faces: [f("🚀", "rocket", "Rocket", BLUE), f("🔥", "fire", "Fire", PURPLE), f("👑", "crown", "Crown", PINK)] },
  { style: "oldfilm", look: "Old cartoon", faces: [f("🍿", "popcorn", "Popcorn", ORANGE), f("🎬", "clapper", "Clapperboard", YELLOW), f("🌙", "moon", "Moon", BLUE)] },
  { style: "shapes", look: "Simple shapes", faces: [f("🌈", "rainbow", "Rainbow", BLUE), f("💜", "heart", "Heart", YELLOW), f("🏀", "basketball", "Basketball", TEAL), f("⚽", "football", "Football", GREEN)] },
  { style: "felt", look: "Felt", faces: [f("🧸", "teddy", "Teddy", GREEN), f("🎃", "pumpkin", "Pumpkin", PURPLE), f("🧠", "brain", "Brain", TEAL)] },
  { style: "spirits", look: "Light spirit", faces: [f("🙂", "wisp", "Wisp", PURPLE), f("❄️", "snowflake", "Snowflake", BLUE), f("✨", "stardust", "Stardust", VIOLET)] },
  { style: "crayon", look: "Crayon", faces: [f("🦖", "dino", "Dinosaur", YELLOW), f("🐙", "octopus", "Octopus", TEAL), f("🐰", "bunny", "Bunny", GREEN)] },
  { style: "space", look: "Space poster", faces: [f("🛸", "saucer", "Flying saucer", PURPLE), f("🤖", "robot", "Robot", ORANGE), f("🧑‍🚀", "astronaut", "Astronaut", VIOLET)] },
  { style: "tarot", look: "Tarot card", faces: [f("🌞", "sun", "Sun", VIOLET), f("🦀", "hermit", "Hermit crab", TEAL), f("🐹", "hamster", "Hamster", PINK)] },
  { style: "xray", look: "X-ray", faces: [f("🐐", "goat", "Goat", BLUE), f("🥚", "egg", "Egg", GREEN), f("🎁", "gift", "Present", PINK)] },
  { style: "blueprint", look: "Blueprint", faces: [f("🦆", "duck", "Duck", BLUE), f("🖨️", "printer", "Printer", ORANGE), f("☁️", "cloud", "Rain cloud", PURPLE)] },
  { style: "linocut", look: "Linocut", faces: [f("🐑", "sheep", "Black sheep", GREEN), f("🦝", "raccoon", "Raccoon", YELLOW), f("🕷️", "spider", "Spider", TEAL)] },
  { style: "mosaic", look: "Mosaic", faces: [f("🐦", "pigeon", "Pigeon", ORANGE), { ...f("🍇", "grapes", "Grapes", GREEN), grown: true }, f("🐭", "mouse", "Mouse", BLUE)] },
  { style: "balloon", look: "Balloon", faces: [f("🐡", "pufferfish", "Pufferfish", BLUE), f("🦔", "hedgehog", "Hedgehog", TEAL), f("🐘", "elephant", "Elephant", YELLOW)] },
  { style: "toy", look: "Toy model", faces: [f("🔋", "battery", "Battery", PURPLE), f("📺", "telly", "Television", TEAL), f("🥔", "potato", "Couch potato", GREEN)] },
  { style: "riso", look: "Riso print", faces: [f("🥑", "avocado", "Avocado", ORANGE), f("🧅", "onion", "Onion", BLUE), f("📼", "cassette", "Cassette", YELLOW)] },
  { style: "embroidery", look: "Embroidery", faces: [f("🧦", "sock", "Odd sock", YELLOW), f("🦥", "sloth", "Sloth", GREEN), { ...f("🍸", "olive", "Olive", PINK), grown: true }] },
  { style: "woodblock", look: "Woodblock", faces: [f("🐵", "monkey", "Snow monkey", BLUE), f("🌋", "volcano", "Volcano", ORANGE), f("🌳", "bonsai", "Bonsai", VIOLET)] },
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

module.exports = { FAMILIES, FACES, COLOURS, freshFace };
