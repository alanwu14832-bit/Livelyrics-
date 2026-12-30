// look.cjs: a model as the stage draws it, without starting the site.
//
//   node scripts/blender/look.cjs <id> <out.png>            a sheet: verse, chorus, two more colours, close up, bridge, print
//   node scripts/blender/look.cjs <id> <out.png> one '{"open":1,"colors":"rose","crop":[0.3,0.3,0.7,0.7]}'   one picture
//   … one '[{…},{…}]'  a sheet of these pictures, two to a row; each may name another model: {"id":"lantern"}
//   … old        the model built from its parts, for comparison (sheet or one)
//   node scripts/blender/look.cjs thumbs [id …]             the menus' pictures again: public/sculptures/<id>.webp
//
// Needs Chromium (Playwright's) and ffmpeg. The pictures are the 3D pass alone: the finish (bloom, grade) is not on them.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const root = path.join(__dirname, "..", "..");
const { chromium } = require("playwright");

const [id, out, ...rest] = process.argv.slice(2);
const menu = id === "thumbs";
if (!id || (!out && !menu)) {
  console.error("look.cjs <id> <out.png> [one '{…}'] [old]   |   look.cjs thumbs [id …]");
  process.exit(1);
}
const old = rest.includes("old");
const one = rest.indexOf("one");
const [W, H] = [960, 540];
const base = { id, w: W, h: H, old };
const SHEET = [
  { ...base, colors: "rose", open: 0 },
  { ...base, colors: "rose", open: 1 },
  { ...base, colors: "city", open: 1, from: [24, 4] },
  { ...base, colors: "ember", open: 0.6, from: [-28, 0] },
  { ...base, colors: "rose", open: 1, crop: [0.32, 0.36, 0.68, 0.72] },
  { ...base, colors: "ice", open: 0.8, turn: 1 },
  { ...base, colors: "rose", open: 0, print: true },
  { ...base, colors: "rose", open: 1, print: true },
];
// (a list of pictures makes a sheet of its own; each may name another model: "id")
const shots = one >= 0 ? [JSON.parse(rest[one + 1] ?? "{}")].flat().map((q) => ({ ...base, colors: "rose", open: 1, ...q })) : SHEET;

(async () => {
  const { outputFiles } = require("esbuild").buildSync({
    entryPoints: [path.join(__dirname, "look-page.ts")], bundle: true, write: false, format: "iife", target: "es2022", logLevel: "error",
    alias: { "@": path.join(root, "src") }, loader: { ".json": "json" },
  });
  const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  page.on("console", (m) => ["error", "warning"].includes(m.type()) && console.error(`  [page] ${m.text()}`));
  // (nothing leaves this machine: the page and the models are answered from the disk)
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>look</title>" });
    const file = path.join(root, "public", path.normalize(u.pathname));
    if (!file.startsWith(path.join(root, "public")) || !fs.existsSync(file)) return route.fulfill({ status: 404, body: "" });
    return route.fulfill({ body: fs.readFileSync(file), contentType: file.endsWith(".webp") ? "image/webp" : "application/octet-stream" });
  });
  await page.goto("http://look.local/");
  await page.addScriptTag({ content: outputFiles[0].text });
  if (menu) {
    const all = await page.evaluate(() => window.thumbs);
    const ids = out ? [out, ...rest] : all;
    for (const m of ids) {
      const webp = await page.evaluate((x) => window.thumb(x), m);
      fs.writeFileSync(path.join(root, "public", "sculptures", `${m}.webp`), Buffer.from(webp.split(",")[1], "base64"));
    }
    console.log(`${ids.length} pictures in public/sculptures`);
    return browser.close();
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-"));
  const files = [];
  const told = [];
  try {
    for (const [i, q] of shots.entries()) {
      const r = await page.evaluate((x) => window.shoot(x), q);
      const f = path.join(dir, `${i}.png`);
      fs.writeFileSync(f, Buffer.from(r.png.split(",")[1], "base64"));
      files.push(f);
      told.push(`${q.print ? "print" : q.colors}${q.open} ${r.told} ${r.ms} ms`);
    }
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    if (files.length === 1) fs.copyFileSync(files[0], out);
    else {
      const at = files.map((_, i) => `${(i % 2) * W}_${Math.floor(i / 2) * H}`).join("|");
      execFileSync("ffmpeg", ["-v", "error", "-y", ...files.flatMap((f) => ["-i", f]), "-filter_complex", `${files.map((_, i) => `[${i}:v]`).join("")}xstack=inputs=${files.length}:layout=${at}`, "-frames:v", "1", out]);
    }
    console.log(`${id}${old ? " (from its parts)" : ""}: ${told.join(", ")}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
