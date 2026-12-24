// Aurora's own faces: one list (src/lib/faces.js), its pictures, and what the website and the apps know of it.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { FACES, FAMILIES, MOODS, COLOURS, freshFace } = require("../src/lib/faces");
const ROOT = path.join(__dirname, "..");

test("every face the pickers offered before is still there, and each is one emoji the server takes", () => {
  const before = "🍿 🎬 🦊 🐼 🚀 🌵 🦖 👾 🐳 🌙 ⚡ 🔥 🐱 🐶 🦉 🐸 🦄 🐧 🍕 🍩 ☕ 🌈 🎧 🎮 🏀 ⚽ 🌊 🍁 🎃 ❄️ 💜 🛸 🧠 🕶️ 👑 🧸 🙂".split(" ");
  const ids = FACES.map((f) => f.id);
  assert.deepEqual(before.filter((e) => !ids.includes(e)), []);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(FACES.map((f) => f.name)).size, FACES.length);
  for (const f of FACES) {
    assert.ok(f.id.length <= 8, `${f.name}: longer than a profile stores`);
    assert.ok(COLOURS.includes(f.colour) && f.says, f.name);
  }
  for (const s of FAMILIES) assert.ok(s.faces.length >= 3 && s.faces.length <= 5, s.style);
});

test("every face has its pictures, and the website and the apps know the same ones", async () => {
  const web = await import("../public/js/facelist.js");
  const flat = FAMILIES.flatMap((s) => s.faces.map((f) => ({ id: f.id, name: f.name, says: f.says, colour: f.colour, look: s.look, mood: f.mood, ...(f.grown ? { grown: true } : {}) })));
  assert.deepEqual(web.FACES, flat, "node tools/faces/render.js build");
  assert.deepEqual(web.MOODS, MOODS, "node tools/faces/render.js lists");
  const app = fs.readFileSync(path.join(ROOT, "tv-native", "src", "faceList.ts"), "utf8");
  for (const m of MOODS) assert.ok(app.includes(`{id: '${m.id}', says: '${m.says}'}`), m.id);
  assert.equal((app.match(/\{id: '[^']+', name: '/g) || []).length, flat.length);
  for (const f of flat) {
    assert.ok(app.includes(`{id: '${f.id}', name: '${f.name}', says: '${f.says}', colour: '${f.colour}', look: '${FAMILIES.find((s) => s.faces.some((x) => x.id === f.id)).look}', mood: '${f.mood}'`), f.name);
    for (const k of ["", "-s", "-b"]) {
      const webp = fs.readFileSync(path.join(ROOT, "public", "faces", `${f.name}${k}.webp`));
      assert.equal(webp.toString("latin1", 8, 12), "WEBP");
      assert.ok(webp.equals(fs.readFileSync(path.join(ROOT, "tv-native", "src", "assets", "faces", `${f.name}${k.replace("-", "_")}.webp`))), `${f.name}${k}`);
    }
  }
});

test("every face has one mood", () => {
  assert.equal(MOODS.map((m) => m.says).join(", "), "Happy, Chill, Cozy, Cheeky, Angry, Dreamy, Neon, Movie night");
  for (const f of FACES) assert.ok(MOODS.some((m) => m.id === f.mood), `${f.name}: ${f.mood}`);
  // enough to choose from in each, and in each enough that anybody may be given
  for (const m of MOODS) {
    const of = FACES.filter((f) => f.mood === m.id);
    assert.ok(of.length >= 9 && of.length <= 16, `${m.id}: ${of.length}`);
    assert.ok(of.filter((f) => !f.grown).length >= 6, `${m.id}: too few that are not grown`);
  }
});

test("somebody new gets a face that nobody has yet, and later one that few have", () => {
  const all = FACES.map((f) => f.id);
  assert.equal(freshFace(all.filter((e) => e !== "🦊")).id, "🦊");
  assert.equal(freshFace([...all, ...all.filter((e) => e !== "🐧")]).id, "🐧");
  assert.ok(freshFace([]).id);
  // the ones for who picks them are never given to anybody
  const grown = FACES.filter((f) => f.grown).map((f) => f.id);
  assert.ok(grown.length);
  assert.ok(!grown.includes(freshFace(all.filter((e) => !grown.includes(e))).id));
  assert.ok(freshFace(["🐻", null, undefined]).id); // (an emoji that is no face of ours, or none)
});
