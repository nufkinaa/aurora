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
