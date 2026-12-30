// rig.cjs <id> : a library model's rig as JSON — what kit.py hangs the Blender shapes on.
// (the library is TypeScript: it is bundled on the way in, nothing is written)
const path = require("path");
const root = path.join(__dirname, "..", "..");
const { outputFiles } = require("esbuild").buildSync({
  stdin: { contents: `export { libraryModel, LIBRARY_IDS } from "./src/lib/stage/sculpture/library";`, resolveDir: root, loader: "ts" },
  bundle: true, write: false, platform: "node", format: "cjs", logLevel: "error", alias: { "@": path.join(root, "src") },
});
const m = { exports: {} };
new Function("module", "exports", "require", outputFiles[0].text)(m, m.exports, require);
const id = process.argv[2];
const hit = id && m.exports.libraryModel(id);
if (!hit) {
  console.error(`no library model "${id ?? ""}" (${m.exports.LIBRARY_IDS.join(", ")})`);
  process.exit(1);
}
const { materials, groups, lights, camera, light, floor, size } = hit.sculpture;
process.stdout.write(JSON.stringify({ id, name: hit.name, materials, groups, lights, camera, light, floor, size: hit.size ?? size }));
