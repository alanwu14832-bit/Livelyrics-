// End-to-end check of 雕塑畫面 (round 42) in a real browser, against a production server and this repo's
// Claude stub (scripts/claude-stub.cjs, started in-process here). Never calls the real API.
//
//   NEXT_DIST_DIR=.next-piece npm run build
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-piece LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:3468 \
//   NEXT_DIST_DIR=.next-piece npx next start -p 3401
//   BASE=http://localhost:3401 STUB_PORT=3468 SHOTS=/tmp/shots [PARTS=panel,export,old,claude] node scripts/e2e-piece.cjs
//
// Checks: a piece picked in 雕塑畫面 is the stage's picture, clear of the words; it rests, gathers, opens
// once in the chorus, holds and comes back down; its material, light, side and pose follow the panel;
// the picture it replaced comes back unchanged, without a request to Claude; a song without a picture of
// its own can use one, and picking one shows it where the picture was switched off; WebGL1 falls back to
// the flat picture; the export draws the same frame twice; the loop file closes on itself; the sheet
// fits a 390 px screen; Claude can choose a piece, and nobody measures or reviews it afterwards.
// A machine without WebGL2 says so, in the console and before an export.
// The loop file is read with ffmpeg; without it on the machine that one check is skipped.
const { chromium } = (() => {
  for (const id of ["playwright", "/opt/node22/lib/node_modules/playwright"]) {
    try {
      return require(id);
    } catch {
      /* try the next location */
    }
  }
  throw new Error("找不到 Playwright：請先執行 npm i --no-save playwright 與 npx playwright install chromium");
})();
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createClaudeStub } = require("./claude-stub.cjs");

const BASE = process.env.BASE || "http://localhost:3401";
const SHOTS = process.env.SHOTS || "";
const STUB_PORT = Number(process.env.STUB_PORT || 3468);
const REPO = path.resolve(__dirname, "..");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
const WAIT = 180_000;
/** which parts to run (software GL is slow: they can also run one by one) */
const PARTS = new Set((process.env.PARTS || "panel,export,old,claude").split(","));

const results = [];
const problems = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const TITLE = "慢流";
const ARTIST = "浮島樂團";

async function api(method, url, body) {
  // the server composes and checks a picture on its one thread: a kept-alive connection may be dropped meanwhile
  const go = (left) =>
    fetch(BASE + url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }).catch((e) =>
      left ? new Promise((r) => setTimeout(r, 500)).then(() => go(left - 1)) : Promise.reject(e),
    );
  const res = await go(8);
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function process_(id, body) {
  const run = await fetch(`${BASE}/api/projects/${id}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const text = await run.text();
  if (!/"type":"done"/.test(text)) throw new Error(`process did not finish: ${text.slice(-300)}`);
}

async function makeSong() {
  const wav = fs.readFileSync(path.join(REPO, "fixtures/demo-song.wav"));
  const lrc = fs.readFileSync(path.join(REPO, "fixtures/demo-lyrics.lrc"), "utf8");
  const form = new FormData();
  form.set("audio", new Blob([wav], { type: "audio/wav" }), "demo-song.wav");
  form.set("meta", JSON.stringify({ title: TITLE, artist: ARTIST, duration: 73 }));
  form.set("analysis", "null");
  const created = await fetch(`${BASE}/api/projects`, { method: "POST", body: form });
  if (!created.ok) throw new Error(`create: ${created.status} ${await created.text()}`);
  const project = await created.json();
  await process_(project.id, { lyricsText: lrc, free: true });
  // 「平面」 gives a drawn picture to start from
  await process_(project.id, { steps: ["scene"], free: true, instruction: "平面的畫面" });
  return project.id;
}

function watch(page, label) {
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on("console", (m) => {
    // software GL chatter (the LED safety readback) is not this feature's
    if (m.type() === "error" && !/GL Driver Message|READ-usage buffer|too many errors|WebGL/i.test(m.text())) problems.push(`[${label}] console: ${m.text().slice(0, 200)}`);
  });
}

/** The stage lab on a stored song at song time `t` (frozen clock): what the stage says it shows, and the frame, once the piece is drawn (or refused). */
async function stageAt(page, id, t, extra = "") {
  await page.goto(`${BASE}/stage-lab?chrome=0&play=0&aq=0&project=${id}&program=plan&t=${t}${extra}`, { waitUntil: "load", timeout: WAIT });
  await page.waitForFunction(
    () => {
      const e = document.querySelector("[data-stage-backend]");
      return e && e.getAttribute("data-scene-program") === "ready" && /drawn|failed/.test(e.getAttribute("data-scene-monument") ?? "");
    },
    null,
    { timeout: WAIT },
  );
  // the LED safety pass eases in over a few frames, and software GL draws about one a second
  await page.evaluate(() => new Promise((r) => { let n = 0; const next = () => (++n > 9 ? r() : requestAnimationFrame(next)); requestAnimationFrame(next); }));
  await page.waitForTimeout(2500);
  const info = await page.evaluate(() => {
    const stage = document.querySelector("[data-stage-backend]");
    return {
      text: (document.querySelector("[data-type-layer]")?.textContent ?? "").trim(),
      program: stage?.getAttribute("data-scene-program") ?? null,
      piece: stage?.getAttribute("data-scene-monument") ?? null,
      backend: stage?.getAttribute("data-stage-backend") ?? null,
    };
  });
  const png = await page.screenshot();
  // (left open it would go on drawing, and with software GL a press on the overview next to it takes half a minute)
  await page.goto("about:blank");
  return { ...info, png };
}

async function difference(page, a, b, shrink = 1) {
  return page.evaluate(
    async ([x, y, k]) => {
      const load = async (b64) => createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
      const [ia, ib] = await Promise.all([load(x), load(y)]);
      const read = (bitmap) => {
        const w = Math.round(bitmap.width / k);
        const h = Math.round(bitmap.height / k);
        const g = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true });
        g.imageSmoothingQuality = "high";
        g.drawImage(bitmap, 0, 0, w, h);
        return g.getImageData(0, 0, w, h).data;
      };
      const da = read(ia);
      const db = read(ib);
      let changed = 0;
      let sum = 0;
      for (let i = 0; i < da.length; i += 4) {
        const d = Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2]);
        sum += d;
        if (d > 6) changed++;
      }
      const n = da.length / 4;
      return { changed: changed / n, mean: sum / n };
    },
    [a.toString("base64"), b.toString("base64"), shrink],
  );
}
const fmt = (d) => `changed ${(d.changed * 100).toFixed(2)}% mean ${d.mean.toFixed(3)}`;

/** Luma (0..255) of the whole frame, of its halves, of a box (fractions, y down), and how much of the frame is lit. */
async function look(page, png, box) {
  return page.evaluate(
    async ([b64, z]) => {
      const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
      const g = new OffscreenCanvas(bm.width, bm.height).getContext("2d");
      g.drawImage(bm, 0, 0);
      const d = g.getImageData(0, 0, bm.width, bm.height).data;
      const s = { all: 0, left: 0, right: 0, box: 0, lit: 0 };
      let inBox = 0;
      for (let y = 0; y < bm.height; y++)
        for (let x = 0; x < bm.width; x++) {
          const i = (y * bm.width + x) * 4;
          const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          s.all += l;
          if (x * 2 < bm.width) s.left += l;
          else s.right += l;
          if (l > 60) s.lit++;
          if (x >= z.x * bm.width && x < (z.x + z.w) * bm.width && y >= z.y * bm.height && y < (z.y + z.h) * bm.height) {
            s.box += l;
            inBox++;
          }
        }
      const n = bm.width * bm.height;
      return { all: s.all / n, left: (2 * s.left) / n, right: (2 * s.right) / n, box: s.box / Math.max(1, inBox), lit: s.lit / n };
    },
    [png.toString("base64"), box],
  );
}

/** One frame of the export's offline renderer at `time` ("0:21.00"), as PNG bytes. */
async function exportFrame(page, time) {
  await page.locator("#preview-time").fill(time);
  await page.getByRole("button", { name: "單格預覽" }).click();
  await page.waitForSelector('button[aria-busy="true"]', { timeout: 5000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector("img[data-export-preview]") && !document.querySelector('button[aria-busy="true"]'), null, { timeout: 400_000 });
  await page.waitForTimeout(400);
  const b64 = await page.evaluate(async () => {
    const img = document.querySelector("img[data-export-preview]");
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d").drawImage(img, 0, 0);
    return c.toDataURL("image/png").split(",")[1];
  });
  return Buffer.from(b64, "base64");
}

const program = async (id) => (await api("GET", `/api/projects/${id}`)).plan.sceneProgram;
const setProgram = async (id, sceneProgram) => {
  const { plan } = await api("GET", `/api/projects/${id}`);
  return api("PATCH", `/api/projects/${id}`, { plan: { ...plan, sceneProgram } });
};

/** Press something in the open sheet and wait until the panel says the piece it leads to. */
async function press(page, id, testId, want) {
  await page.getByTestId(testId).click();
  await page.waitForFunction((w) => document.querySelector("[data-testid=piece-panel]")?.getAttribute("data-piece") === w, want, { timeout: 60_000 });
  return program(id);
}
const closeSheet = async (page) => {
  await page.keyboard.press("Escape");
  await page.getByTestId("piece-ribbon").waitFor({ state: "hidden", timeout: 10_000 });
};

/** Every frame of a clip, small, as raw RGB (ffmpeg). */
function clipFrames(file, w = 160, h = 90) {
  const out = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-vf", `scale=${w}:${h}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 30 });
  if (out.error || out.status !== 0) return null;
  const size = w * h * 3;
  return Array.from({ length: Math.floor(out.stdout.length / size) }, (_, i) => out.stdout.subarray(i * size, (i + 1) * size));
}
const apart = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;

const BACKDROP = `vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  return mix(uBg * 0.35, uPri * 0.1, uv.y * uv.y) * (1.0 - 0.5 * wordsMask(uv, 0.08));
}`;

(async () => {
  const stub = createClaudeStub({ fallback: JSON.stringify({ seen: "（替身）", verdict: "keep", notes: "替身：畫面成立。", program: null }) });
  await stub.listen(STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const id = await makeSong();
    const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const lab = await context.newPage();
    watch(lab, "lab");
    const wide = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    wide.setDefaultNavigationTimeout(90_000);
    const page = await wide.newPage();
    watch(page, "overview");
    const original = await program(id);
    check("the song starts with a drawn picture", !original.monument && !original.sculpture, original.title);

    // --- picking one -------------------------------------------------------
    if (PARTS.has("panel")) {
      await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
      await page.getByTestId("piece-open").waitFor({ timeout: WAIT });
      const asked = stub.log().length;
      await page.getByTestId("piece-open").click();
      const pictures = await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll('img[src^="/pieces/"]')];
        await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
        return imgs.map((i) => i.naturalWidth);
      });
      check("the sheet shows a picture of every form", pictures.length === 7 && pictures.every((w) => w > 100), `${pictures.length} pictures`);
      const ribbon = await press(page, id, "piece-ribbon", "ribbon/silver");
      check("picking a form makes it the song's picture and keeps the picture it replaced", ribbon.monument.form === "ribbon" && ribbon.replaced?.source === original.source && ribbon.enabled === true, `${original.title} → ${ribbon.title}`);
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        await page.waitForTimeout(800);
        await page.screenshot({ path: path.join(SHOTS, "piece-sheet.png") });
      }
      // the sheet stays open: material, light, side and pose are tuned while it shows
      const obsidian = await press(page, id, "material-obsidian", "ribbon/obsidian");
      check("another material keeps the pose", obsidian.monument.material === "obsidian" && JSON.stringify(obsidian.monument.vary) === JSON.stringify(ribbon.monument.vary));
      await press(page, id, "material-silver", "ribbon/silver");

      // --- on the stage ------------------------------------------------------
      const side = ribbon.sections[0].zone.x < 0.3 ? "left" : "right"; // the words' side
      const other = side === "left" ? "right" : "left";
      const zone = ribbon.sections.find((s) => s.sectionId === original.sections[2].sectionId).zone;
      const at = {};
      for (const [name, t] of [["verse", 14], ["build", 22.8], ["open", 27], ["held", 42], ["last", 58], ["outro", 72.5]]) {
        const f = await stageAt(lab, id, t, "&lyrics=0");
        at[name] = { ...f, ...(await look(lab, f.png, zone)) };
        if (SHOTS) fs.writeFileSync(path.join(SHOTS, `piece-${name}.png`), f.png);
      }
      const line = (k) => Object.entries(at).map(([n, v]) => `${n} ${v[k].toFixed(k === "lit" ? 3 : 1)}`).join(", ");
      check("the stage draws the piece", Object.values(at).every((v) => v.piece === "drawn" && v.program === "ready"), `${at.open.backend} / ${at.open.piece}`);
      check("it rests, gathers, opens in the chorus, holds, and comes back down", at.verse.lit < at.build.lit && at.build.lit < at.open.lit && at.held.lit > at.verse.lit * 1.3 && at.last.lit > at.verse.lit * 1.3 && at.outro.lit < at.verse.lit, `lit ${line("lit")}`);
      // (just after the opening the air is lit for a few seconds; and since round 46 the lamps answer the drums, so
      // the darkest corner of a held chorus is a grey level or two lighter on a hit: 15.0–15.2 before, 16.6–16.8 now)
      check("the words' side stays dark through all of it", Object.entries(at).every(([n, v]) => v.box < (n === "open" ? 24 : 18)) && at.open[other] > at.open[side] * 2.5, `words ${line("box")}`);
      const sung = await stageAt(lab, id, 27);
      check("the lyric is on it", sung.text.length > 0 && sung.piece === "drawn", sung.text.slice(0, 20));
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "piece-lyric.png"), sung.png);
      const again = await stageAt(lab, id, 27, "&lyrics=0");
      // (a paused stage keeps drifting slowly on the scene clock, so the two are one pose, not one frame; the
      // export part checks frame for frame)
      const same = await difference(lab, at.open.png, again.png, 4);
      const moved = await difference(lab, at.open.png, at.verse.png, 4);
      check("the same moment is the same pose, however it is reached", same.mean < moved.mean * 0.1, `again ${same.mean.toFixed(2)}, verse to chorus ${moved.mean.toFixed(1)}`);
      const old = await stageAt(lab, id, 27, "&gl=1&lyrics=0");
      check("WebGL1 shows the flat picture instead, not nothing", old.backend === "webgl1" && old.piece !== "drawn" && old.program === "ready" && (await look(lab, old.png, zone)).all > 3, `${old.backend} / ${old.piece}`);

      // --- tuning ------------------------------------------------------------
      const flip = side === "left" ? "左邊" : "右邊"; // where the words are now, so the piece goes there
      await page.getByRole("radio", { name: flip, exact: true }).or(page.getByRole("tab", { name: flip, exact: true })).or(page.getByRole("button", { name: flip, exact: true })).first().click();
      await page.waitForTimeout(1500);
      const flipped = await program(id);
      const fl = await look(lab, (await stageAt(lab, id, 27, "&lyrics=0")).png, zone);
      check("the other side: the piece and the words change places", flipped.sections[2].zone.x !== ribbon.sections[2].zone.x && fl[side] > fl[other] * 2.5, `left ${fl.left.toFixed(1)}, right ${fl.right.toFixed(1)}`);
      await page.getByRole("radio", { name: "冰藍", exact: true }).or(page.getByRole("tab", { name: "冰藍", exact: true })).or(page.getByRole("button", { name: "冰藍", exact: true })).first().click();
      await page.waitForTimeout(1500);
      await page.getByTestId("piece-pose").click();
      await page.waitForTimeout(1500);
      const posed = await program(id);
      check("冰藍 and 換一個姿態 are saved, the first picture still behind them", posed.monument.tone === "ice" && JSON.stringify(posed.monument.vary) !== JSON.stringify(ribbon.monument.vary) && posed.replaced?.source === original.source, JSON.stringify(posed.monument));
      await closeSheet(page);

      // --- a phone's width, and back again -----------------------------------
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByTestId("piece-open").click();
      await page.getByTestId("piece-helix").waitFor();
      await page.waitForTimeout(600);
      const spill = await page.evaluate(() => {
        const sheet = document.querySelector('[role="dialog"]');
        const inside = [...(sheet?.querySelectorAll("button, img") ?? [])].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).length;
        return { page: document.documentElement.scrollWidth - window.innerWidth, inside };
      });
      check("the sheet fits a 390 px screen", spill.page <= 0 && spill.inside === 0, JSON.stringify(spill));
      if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "piece-sheet-390.png") });
      await page.getByTestId("piece-remove").click();
      await page.waitForFunction(() => document.querySelector("[data-testid=piece-panel]")?.getAttribute("data-piece") === "", null, { timeout: 60_000 });
      const back = await program(id);
      check("「換回原本的畫面」 brings the first picture back, unchanged", back.source === original.source && !back.monument && !back.replaced && JSON.stringify(back.sections) === JSON.stringify(original.sections), back.title);
      await page.setViewportSize({ width: 1280, height: 900 });

      // --- every song --------------------------------------------------------
      await setProgram(id, { ...original, enabled: false });
      await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
      await page.getByTestId("piece-open").click();
      const shown = await press(page, id, "piece-lily", "lily/silver");
      await page.getByTestId("piece-remove").click();
      await page.waitForFunction(() => document.querySelector("[data-testid=piece-panel]")?.getAttribute("data-piece") === "", null, { timeout: 60_000 });
      const off = await program(id);
      check("a picture that was switched off: the piece shows, and it is off again afterwards", shown.enabled === true && off.enabled === false && off.source === original.source);
      await setProgram(id, null);
      await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
      await page.getByTestId("piece-open").click();
      const first = await press(page, id, "piece-ring", "ring/silver");
      await closeSheet(page);
      const ring = await stageAt(lab, id, 34);
      check("a song without a picture of its own can use a piece", first.monument.form === "ring" && !first.replaced && ring.piece === "drawn" && ring.program === "ready");
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "piece-ring.png"), ring.png);
      check("none of it asked Claude", stub.log().length === asked, `${stub.log().length - asked} requests`);
    }

    // --- the export and the loop file --------------------------------------
    if (PARTS.has("export")) {
      if ((await program(id)).monument?.form !== "ring") {
        await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
        await page.getByTestId("piece-open").click();
        await press(page, id, "piece-ring", "ring/silver");
      }
      const whole = await api("GET", `/api/projects/${id}`);
      await api("PATCH", `/api/projects/${id}`, { output: { preset: "custom", width: 640, height: 360 } });
      for (const p of [...wide.pages(), ...context.pages()]) if (p !== page && p !== lab) await p.close();
      await lab.goto("about:blank");
      await page.goto("about:blank");
      const exp = await wide.newPage();
      watch(exp, "export");
      await exp.goto(`${BASE}/p/${id}/export`, { waitUntil: "networkidle" });
      await exp.waitForSelector("#preview-time", { timeout: 60_000 });
      const a = await exportFrame(exp, "0:34.00");
      const b = await exportFrame(exp, "0:34.00");
      const twice = await difference(exp, a, b);
      check("the export draws the piece, the same frame twice", twice.changed === 0 && (await look(exp, a, { x: 0, y: 0, w: 1, h: 1 })).lit > 0.03, fmt(twice));
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "piece-export.png"), a);

      const values = await exp.getByLabel("循環檔的長度").locator("option").evaluateAll((os) => os.map((o) => o.value));
      await exp.getByLabel("循環檔的長度").selectOption(values[0]);
      // into memory, not a folder: the folder picker is the browser's own window
      const folder = exp.getByRole("switch", { name: "直接存到資料夾" });
      if ((await folder.count()) && (await folder.isChecked())) await folder.click();
      await exp.getByTestId("loop-start").click();
      const link = exp.locator("[data-export-file]").first();
      await link.waitFor({ timeout: 600_000 });
      const [download] = await Promise.all([exp.waitForEvent("download"), link.click()]);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "piece-loop-"));
      const file = path.join(dir, download.suggestedFilename());
      await download.saveAs(file);
      const frames = clipFrames(file);
      if (!frames) console.log("SKIP the loop file closes on itself — no ffmpeg here");
      else {
        const steps = frames.slice(1).map((f, i) => apart(f, frames[i]));
        const seam = apart(frames[0], frames[frames.length - 1]);
        const typical = [...steps].sort((x, y) => x - y)[Math.floor(steps.length * 0.9)];
        const range = Math.max(...frames.filter((_, i) => i % 6 === 0).map((f) => apart(f, frames[0])));
        check("the loop file closes on itself, and moves in between", frames.length > 60 && seam <= typical * 1.5 + 0.2 && range > 2, `${path.basename(file)}: ${frames.length} frames, seam ${seam.toFixed(2)}, a usual step up to ${typical.toFixed(2)}, furthest ${range.toFixed(1)}`);
      }
      if (SHOTS) fs.copyFileSync(file, path.join(SHOTS, path.basename(file)));
      fs.rmSync(dir, { recursive: true, force: true });
      await exp.close();
      await api("PATCH", `/api/projects/${id}`, { output: whole.output });
    }

    // --- a machine that cannot draw it (no WebGL2) says so ------------------
    if (PARTS.has("old")) {
      if (!(await program(id)).monument) {
        await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
        await page.getByTestId("piece-open").click();
        await press(page, id, "piece-ring", "ring/silver");
        await page.goto("about:blank");
      }
      const older = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "zh-TW" });
      await older.addInitScript(() => {
        const real = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
          return kind === "webgl2" ? null : real.call(this, kind, ...rest);
        };
      });
      const desk = await older.newPage();
      watch(desk, "console without WebGL2");
      await desk.goto(`${BASE}/p/${id}`, { waitUntil: "load", timeout: WAIT });
      const notice = desk.locator("[data-piece-notice]").first();
      await notice.waitFor({ timeout: 60_000 }).catch(() => {});
      check("the console says that this machine cannot draw the piece", (await notice.count()) === 1 && (await notice.innerText()).includes("雕塑畫面"));
      await desk.close();
      const file = await older.newPage();
      watch(file, "export without WebGL2");
      await file.goto(`${BASE}/p/${id}/export`, { waitUntil: "networkidle" });
      await file.waitForSelector("#preview-time", { timeout: 60_000 });
      await exportFrame(file, "0:34.00");
      check("…and so does the export, before anything is written", (await file.getByText("這台電腦算不出雕塑畫面").count()) > 0);
      await older.close();
    }

    // --- Claude chooses one ------------------------------------------------
    if (PARTS.has("claude")) {
      const song = await api("GET", `/api/projects/${id}`);
      const draft = (sculpture) =>
        JSON.stringify({ title: "慢流", concept: "一朵慢慢打開的海芋。", rationale: "整首歌都在等一個動作。", sculpture, source: BACKDROP, keyMoment: 34, sections: song.plan.sections.map((s) => ({ sectionId: s.id, mode: 0, params: [0.5, 0.5, 0.5, 0.5], zone: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 }, relation: "behind", note: `雕塑在${s.label}` })) });
      const before = stub.log().length;
      stub.queue({ text: draft("piece:cube/silver"), model: "claude-opus-5-6" }, { text: draft("piece:lily/pearl"), model: "claude-opus-5-6" });
      const claudePage = await wide.newPage();
      watch(claudePage, "claude");
      await claudePage.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
      await claudePage.getByTestId("scene-regenerate").click();
      await claudePage.getByLabel("畫面指示").fill("一件會慢慢打開的東西");
      await claudePage.getByTestId("scene-regenerate-go").click();
      let own = null;
      for (let i = 0; i < 240 && !own; i++) {
        const p = await api("GET", `/api/projects/${id}`);
        if (p.status === "ready" && p.plan.sceneProgram.engine === "claude") own = p.plan.sceneProgram;
        else await claudePage.waitForTimeout(500);
      }
      const calls = stub.log().slice(before);
      check("the brief offers the pieces; a form that does not exist goes back with the reason", calls[0]?.prompt.includes("雕塑畫面：不寫 GLSL 主角") && calls[1]?.prompt.includes("cube") === true, `${calls.length} calls`);
      check("Claude's piece is stored with its words, the composition is the stage's", own?.monument?.form === "lily" && own.monument.material === "pearl" && own.sections.every((s) => s.relation === "plain" && s.zone.w < 0.45 && s.note.startsWith("雕塑在")), own ? JSON.stringify(own.monument) : "none");
      const lily = await stageAt(lab, id, 34);
      check("…and drawn", lily.piece === "drawn" && lily.program === "ready", `${lily.program} / ${lily.piece}`);
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "piece-claude.png"), lily.png);
      await claudePage.getByTestId("scene-still").waitFor({ timeout: WAIT });
      await claudePage.waitForTimeout(6000);
      check("nothing asks Claude to measure or review it", stub.log().length === before + 2 && (await claudePage.getByTestId("scene-review-ask").count()) === 0, `${stub.log().length - before} calls`);
    }

    check("no browser error", problems.length === 0, problems.slice(0, 3).join(" | "));
  } catch (e) {
    check("the run completed", false, e.stack?.split("\n").slice(0, 4).join(" ") ?? String(e));
  } finally {
    await browser.close();
    await stub.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
