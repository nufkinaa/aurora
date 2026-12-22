#!/usr/bin/env node
// Every name the server and the website use exists: a variable that was renamed in one place only, an
// export that went while somebody still asks for it. Node says neither before the line runs, and pm2's
// start file (ecosystem.config.js) is run by no test. Read with the type checker of the apps
// (tv-native/node_modules), which looks at nothing but names here.
//
//   node tools/names.js [--ts <folder of typescript>]
"use strict";
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const APPS = path.join(ROOT, "tv-native", "node_modules");
const at = process.argv.indexOf("--ts");
const ts = require(at > 0 ? path.resolve(process.argv[at + 1]) : path.join(APPS, "typescript"));
const types = path.join(at > 0 ? path.resolve(process.argv[at + 1], "..") : APPS, "@types");

const NAMES = new Set([
  2304, 2552, 18004, // no such name
  2305, 2614, 2724, // the module has no such export
  2448, 2454, // used before it is there
  2451, // there twice
]);
const missing = (d) => NAMES.has(d.code) || (d.code === 2339 && /'typeof import\(/.test(ts.flattenDiagnosticMessageText(d.messageText, " ")));

const files = execFileSync("git", ["ls-files", "*.js"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1e8 }).split("\n").filter(Boolean);
const look = (what, list, options) => {
  const program = ts.createProgram(list.map((f) => path.join(ROOT, f)), { noEmit: true, allowJs: true, checkJs: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022, ...options });
  const bad = list.flatMap((f) => program.getSemanticDiagnostics(program.getSourceFile(path.join(ROOT, f)))).filter(missing);
  console.log(`${what}: ${list.length} files, ${bad.length ? bad.length + " missing" : "every name is there"}`);
  for (const d of bad) console.log(`  ${path.relative(ROOT, d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1}  ${ts.flattenDiagnosticMessageText(d.messageText, " ").replace(/import\("[^"]*\/(\w[^"]*)"\)/g, "$1")}`);
  return bad.length;
};

const server = look("server", files.filter((f) => /^(src|scripts|tools|test\/support)\/|^[^/]+\.js$/.test(f)), {
  module: ts.ModuleKind.CommonJS, moduleResolution: ts.ModuleResolutionKind.Node10, types: ["node"], typeRoots: [types], lib: ["lib.es2023.d.ts", "lib.dom.d.ts"],
});
const web = look("website", files.filter((f) => /^public\/(?!js\/vendor\/)/.test(f)), {
  module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, types: [], lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
});
process.exitCode = server + web ? 1 : 0;
