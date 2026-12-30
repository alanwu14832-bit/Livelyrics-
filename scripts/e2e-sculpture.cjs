// End-to-end check of 立體主角 (round 41) in a real browser, against a production server and this repo's
// Claude stub (scripts/claude-stub.cjs, started in-process here). Never calls the real API.
//
//   NEXT_DIST_DIR=.next-sculpt npm run build
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-sculpt LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:3467 \
//   NEXT_DIST_DIR=.next-sculpt npx next start -p 3401
//   BASE=http://localhost:3401 STUB_PORT=3467 SHOTS=/tmp/shots node scripts/e2e-sculpture.cjs
//
// Checks: a model picked in 立體主角 stands on the stage (drawn, not only its backdrop), beside the words,
// brighter and larger in the chorus, made in Blender (round 47): where its file is late it is drawn from its
// parts until the file comes, and where there is no such file it stays so; its size and its removal (the picture it replaced comes back
// unchanged, without a request to Claude); WebGL1 draws it too; the export draws the same frame twice;
// the panel fits a 390 px screen; 「替這首歌做一個立體主角」 asks Claude (Opus 5.6) for a model of the song's
// own, and that model is stored and drawn; a model Claude got wrong is sent back with the reason.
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
const path = require("node:path");
const { createClaudeStub } = require("./claude-stub.cjs");

const BASE = process.env.BASE || "http://localhost:3401";
const SHOTS = process.env.SHOTS || "";
const STUB_PORT = Number(process.env.STUB_PORT || 3467);
const REPO = path.resolve(__dirname, "..");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
const WAIT = 180_000;

const results = [];
const problems = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

const TITLE = "夏夜的最後一班車";
const ARTIST = "浮島樂團";

async function api(method, url, body) {
  // the server composes and checks a picture on its one thread: a kept-alive connection may be dropped meanwhile
  const go = (left) => fetch(BASE + url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }).catch((e) => (left ? new Promise((r) => setTimeout(r, 800)).then(() => go(left - 1)) : Promise.reject(e)));
  const res = await go(8);
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.json();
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
  const run = await fetch(`${BASE}/api/projects/${project.id}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lyricsText: lrc, free: true }) });
  const text = await run.text();
  if (!/"type":"done"/.test(text)) throw new Error(`process did not finish: ${text.slice(-300)}`);
  // the demo song is a night drive and may well get the tram by itself: 「平面」 gives it a drawn picture to start from
  const drawn = await fetch(`${BASE}/api/projects/${project.id}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ steps: ["scene"], free: true, instruction: "平面的畫面" }) });
  if (!/"type":"done"/.test(await drawn.text())) throw new Error("the scene step did not finish");
  return project.id;
}

function watch(page, label) {
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on("console", (m) => {
    // software GL chatter (the LED safety readback) is not this feature's
    if (m.type() === "error" && !/GL Driver Message|READ-usage buffer|too many errors|WebGL/i.test(m.text())) problems.push(`[${label}] console: ${m.text().slice(0, 200)}`);
  });
}

/** The stage lab on a stored song at song time `t` (frozen clock): what the type layer says it shows, the loaded web faces, and the frame. */
async function stageAt(page, id, t, extra = "") {
  await page.goto(`${BASE}/stage-lab?chrome=0&play=0&aq=0&project=${id}&program=plan&t=${t}${extra}`, { waitUntil: "load", timeout: WAIT });
  const settled = () =>
    page.waitForFunction(
      () => {
        const e = document.querySelector("[data-stage-backend]");
        return e && e.getAttribute("data-stage-backend") && e.getAttribute("data-scene-program") !== "pending" && e.getAttribute("data-scene-sculpture") !== "pending";
      },
      null,
      { timeout: WAIT },
    );
  await settled();
  await page.waitForTimeout(5000);
  // (a model is asked for with the first frame, and on a busy machine its shader takes longer than that)
  await settled();
  await page.waitForTimeout(700);
  const info = await page.evaluate(() => {
    const el = document.querySelector("[data-type-layer]");
    return {
      text: (el?.textContent ?? "").trim(),
      recipe: el?.getAttribute("data-recipe") ?? null,
      line: el?.getAttribute("data-line") ?? null,
      program: document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-program") ?? null,
      model: document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-sculpture") ?? null,
      from: document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-sculpture-from") ?? null,
      backend: document.querySelector("[data-stage-backend]")?.getAttribute("data-stage-backend") ?? null,
      finish: document.querySelector("[data-stage-finish]")?.getAttribute("data-stage-finish") ?? null,
      faces: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/["']/g, "")),
    };
  });
  return { ...info, png: await page.screenshot() };
}

/** `shrink` > 1 averages blocks of pixels first: a scene's grain cancels out, a different letter shape does not. */
async function difference(page, a, b, shrink = 1) {
  return page.evaluate(
    async ([x, y, k]) => {
      const load = async (b64) => createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
      const [ia, ib] = await Promise.all([load(x), load(y)]);
      const read = (bitmap) => {
        const w = Math.round(bitmap.width / k);
        const h = Math.round(bitmap.height / k);
        const c = new OffscreenCanvas(w, h);
        const g = c.getContext("2d", { willReadFrequently: true });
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

async function exportPage(context, id) {
  for (const p of context.pages()) await p.goto("about:blank").catch(() => {});
  const page = await context.newPage();
  watch(page, "export");
  await page.goto(`${BASE}/p/${id}/export`, { waitUntil: "networkidle" });
  await page.waitForSelector("#preview-time", { timeout: 60_000 });
  return page;
}

const program = async (id) => (await api("GET", `/api/projects/${id}`)).plan.sceneProgram;

/** Mean luma of the left and the right half of a frame. */
async function halves(page, png) {
  return page.evaluate(async (b64) => {
    const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const c = new OffscreenCanvas(bm.width, bm.height);
    const g = c.getContext("2d");
    g.drawImage(bm, 0, 0);
    const d = g.getImageData(0, 0, bm.width, bm.height).data;
    const s = [0, 0];
    for (let i = 0; i < d.length; i += 4) s[((i / 4) % bm.width) * 2 < bm.width ? 0 : 1] += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return s.map((x) => x / (d.length / 8));
  }, png.toString("base64"));
}

/** Pick a model in the sheet and wait until the project has it. */
async function pick(page, id, model) {
  await page.getByTestId("sculpture-open").click();
  await page.getByTestId(`sculpture-${model}`).click();
  await page.waitForFunction((m) => document.querySelector("[data-testid=sculpture-panel]")?.getAttribute("data-sculpture") === m, model, { timeout: 60_000 });
  return program(id);
}

const BACKDROP = `vec3 scene(vec2 fc) {
  vec2 uv = fc / uRes;
  float side = 0.5 * (uZone.x + uZone.z) < 0.5 ? 0.74 : 0.26;
  float r = length((uv - vec2(side, 0.5)) * vec2(aspect(), 1.0));
  float open = smoothstep(0.3, 0.8, uParams.x);
  return uBg * 0.4 + uPri * exp(-r * r * mix(9.0, 4.0, open)) * (0.14 + 0.4 * open) * (1.0 - 0.9 * wordsMask(uv, 0.08));
}`;
const LIGHTHOUSE = {
  name: "燈塔",
  materials: { wall: { color: "ink", tip: "pri", kind: "matte", tone: 0.5, tipTone: 0.4 }, band: { color: "acc", kind: "satin", tone: 0.5 }, lamp: { color: "acc", kind: "glow", tone: 1, glow: 1.5 }, iron: { color: "bg", kind: "satin", tone: 0.12 } },
  parts: [
    { shape: "lathe", mat: "wall", profile: [[0, 0], [0.62, 0], [0.55, 0.4], [0.42, 1.4], [0.36, 2.2], [0, 2.2]] },
    { shape: "cylinder", mat: "band", at: [0, 0.8, 0], r: 0.51, top: 0.47, h: 0.34 },
    { shape: "cylinder", mat: "iron", at: [0, 2.2, 0], r: 0.5, h: 0.07 },
    { shape: "sphere", mat: "lamp", at: [0, 2.52, 0], r: 0.2, move: { kind: "open", from: 0.6, scale: 1.25 } },
    { shape: "cylinder", mat: "iron", at: [0, 2.8, 0], r: 0.4, top: 0, h: 0.4 },
  ],
  lights: [{ at: [0, 2.52, 0], color: "acc", power: 1.4 }],
  floor: "water",
};

(async () => {
  const stub = createClaudeStub({ fallback: JSON.stringify({ seen: "（替身）", verdict: "keep", notes: "替身：畫面成立。", program: null }) });
  await stub.listen(STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const id = await makeSong();
    const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const lab = await context.newPage();
    watch(lab, "lab");
    const wide = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    wide.setDefaultNavigationTimeout(90_000);
    const page = await wide.newPage();
    watch(page, "overview");
    const original = await program(id);
    check("「平面」 gives a drawn picture, without a model", !original.sculpture && !original.replaced, original.title);

    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await page.getByTestId("sculpture-open").waitFor({ timeout: WAIT });
    const asked = stub.log().length;
    const lantern = await pick(page, id, "lantern");
    check("picking a model stands it in the picture and keeps the picture it replaced", lantern.sculpture.library === "lantern" && lantern.title === "紙燈籠" && (lantern.replaced?.source ?? "") === original.source, `${original.title} → ${lantern.title}`);

    const verse = await stageAt(lab, id, 14);
    const chorus = await stageAt(lab, id, 34);
    const bare = await stageAt(lab, id, 34, "&lyrics=0");
    const zone = lantern.sections[lantern.sections.length > 2 ? 2 : 1].zone;
    const words = zone.x + zone.w / 2 < 0.5 ? 0 : 1;
    const [v, c, b] = [await halves(lab, verse.png), await halves(lab, chorus.png), await halves(lab, bare.png)];
    check("the stage draws the model made in Blender, not only its backdrop", chorus.model === "drawn" && chorus.from === "blender" && chorus.program === "ready", `${chorus.backend} / ${chorus.model} from ${chorus.from}`);
    check("it stands on the other side of the words, and the chorus is brighter than the verse", b[1 - words] > b[words] * 2 && c[1 - words] > v[1 - words] * 1.5, `verse ${v.map((x) => x.toFixed(1))}, chorus ${c.map((x) => x.toFixed(1))}, words ${words ? "right" : "left"}`);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, "sculpture-chorus.png"), chorus.png);
    }
    const old = await stageAt(lab, id, 34, "&gl=1");
    check("WebGL1 draws it too, from its parts", old.backend === "webgl1" && old.model === "drawn" && old.from === "parts" && (await halves(lab, old.png))[1 - words] > c[1 - words] * 0.6, `${old.backend} / ${old.model} from ${old.from}`);

    // its file late, then not there at all: a window of its own each time (the other ones hold the file)
    const file = "**/models/lantern.bin*";
    const slow = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const late = await slow.newPage();
    watch(late, "late");
    let release = () => {};
    const held = new Promise((r) => (release = r));
    // (a request the page has given up meanwhile cannot go on: the next one can)
    await late.route(file, async (route) => (await held, route.continue().catch(() => {})));
    const coming = stageAt(late, id, 34, "&lyrics=0");
    await late.waitForFunction(() => document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-sculpture") === "pending", null, { timeout: WAIT });
    // (a picture takes a while on a busy machine: it is the empty wall if the model was still on its way when it had been taken)
    const waits = () => late.evaluate(() => document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-sculpture") === "pending");
    let empty = null;
    while (!empty && (await waits())) {
      const png = await late.screenshot();
      if (await waits()) empty = await halves(late, png);
    }
    empty ??= [NaN, NaN];
    // the wall does not wait for good…
    const stand = await coming;
    const simple = await halves(late, stand.png);
    check("a file that is late: the backdrop at first, then the model from its parts", stand.model === "drawn" && stand.from === "parts" && simple[1 - words] > empty[1 - words] * 1.3, `${empty.map((x) => x.toFixed(1))} → ${simple.map((x) => x.toFixed(1))}, ${stand.model} from ${stand.from}`);
    // …and what was asked for all along takes over when it comes
    release();
    await late.waitForFunction(() => document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-sculpture-from") === "blender", null, { timeout: WAIT });
    await late.waitForTimeout(5000);
    const there = await late.screenshot();
    const full = await halves(late, there);
    check("…and the one made in Blender when it comes", full[1 - words] > empty[1 - words] * 1.3 && (await difference(late, stand.png, there, 6)).mean > 1, `${simple.map((x) => x.toFixed(1))} → ${full.map((x) => x.toFixed(1))}`);
    await slow.close();
    const cut = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const without = await cut.newPage();
    let refused = 0;
    without.on("pageerror", (e) => problems.push(`[without] pageerror: ${e.message}`));
    await without.route(file, (route) => (refused++, route.fulfill({ status: 404, body: "no" })));
    const parts = await stageAt(without, id, 34, "&lyrics=0");
    check("a file that cannot be had: the model from its parts", parts.model === "drawn" && parts.from === "parts" && refused === 2 && (await halves(without, parts.png))[1 - words] > empty[1 - words] * 1.3, `${parts.model} from ${parts.from}, asked ${refused} times`);
    if (SHOTS) {
      fs.writeFileSync(path.join(SHOTS, "sculpture-late.png"), there);
      fs.writeFileSync(path.join(SHOTS, "sculpture-parts.png"), parts.png);
    }
    await cut.close();

    await page.getByTestId("sculpture-size").getByRole("slider").focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(1500);
    const small = await program(id);
    check("主角大小 is saved: six arrow keys are six steps", small.sculpture.size === 0.7, String(small.sculpture.size));
    const shrunk = await stageAt(lab, id, 34, "&lyrics=0");
    const diff = await difference(lab, bare.png, shrunk.png, 6);
    check("…and the stage follows it", diff.mean > 1, fmt(diff));

    const door = await pick(page, id, "door");
    check("another model keeps the same original picture behind it", door.sculpture.library === "door" && door.replaced.source === original.source);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByTestId("sculpture-open").click();
    await page.getByTestId("sculpture-tram").waitFor();
    const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("the picker fits a 390 px screen", spill <= 0, `${spill}px`);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, "sculpture-picker-390.png") });
    await page.getByTestId("sculpture-remove").click();
    await page.waitForFunction(() => document.querySelector("[data-testid=sculpture-panel]")?.getAttribute("data-sculpture") === "", null, { timeout: 60_000 });
    const back = await program(id);
    check("「拿掉立體主角」 brings the original picture back, unchanged", back.source === original.source && !back.sculpture && !back.replaced && JSON.stringify(back.sections) === JSON.stringify(original.sections), back.title);
    check("none of it asked Claude", stub.log().length === asked, `${stub.log().length - asked} requests`);
    await page.setViewportSize({ width: 1280, height: 900 });

    if (process.env.SKIP_EXPORT !== "1") {
      await pick(page, id, "armillary");
      const exp = await exportPage(wide, id);
      const a = await exportFrame(exp, "0:34.00");
      const b2 = await exportFrame(exp, "0:34.00");
      const same = await difference(exp, a, b2);
      const h = await halves(exp, a);
      check("the export draws the model, the same frame twice", same.changed === 0 && Math.max(...h) > 12, `${fmt(same)}, halves ${h.map((x) => x.toFixed(1))}`);
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "sculpture-export.png"), a);
      await exp.close();
    }

    // Claude writes one of its own: the first answer names a shape that does not exist
    const song = await api("GET", `/api/projects/${id}`);
    const draft = (sculpture) => JSON.stringify({ title: "燈塔", concept: "海邊的一座燈塔。", rationale: "整首歌都在等人回來。", sculpture, source: BACKDROP, keyMoment: 34, sections: song.plan.sections.map((s) => ({ sectionId: s.id, mode: s.kind === "chorus" ? 2 : 0, params: s.kind === "chorus" ? [0.88, 0.7, 0.85, 0.7] : [0.3, 0.3, 0.4, 0.4], zone: { x: 0.07, y: 0.18, w: 0.42, h: 0.58 }, relation: "plain", note: "燈塔" })) });
    const before = stub.log().length;
    stub.queue({ text: draft(JSON.stringify({ parts: [{ shape: "teapot" }] })), model: "claude-opus-5-6" }, { text: draft(JSON.stringify(LIGHTHOUSE)), model: "claude-opus-5-6" });
    const claudePage = await wide.newPage();
    watch(claudePage, "overview");
    await claudePage.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await claudePage.getByTestId("scene-regenerate").click();
    await claudePage.getByRole("button", { name: "替這首歌做一個立體主角", exact: true }).click();
    await claudePage.getByTestId("scene-regenerate-go").click();
    let own = null;
    for (let i = 0; i < 240 && !own; i++) {
      const p = await api("GET", `/api/projects/${id}`);
      if (p.status === "ready" && p.plan.sceneProgram.engine === "claude") own = p.plan.sceneProgram;
      else await claudePage.waitForTimeout(500);
    }
    const calls = stub.log().slice(before);
    check("the scene step asks Opus 5.6, with the model format and the instruction in the prompt", calls[0]?.model === "claude-opus-5-6" && calls[0].prompt.includes("# 立體主角") && calls[0].prompt.includes("替這首歌做一個立體主角"), calls[0]?.model ?? "no request");
    check("a model it got wrong goes back with the reason", calls[1]?.prompt.includes("teapot") === true);
    check("the song's own model is stored", own?.sculpture?.data?.name === "燈塔" && own.model === "claude-opus-5-6", own ? own.title : "none");
    const lit = await stageAt(lab, id, 34);
    check("…and drawn, from its parts", lit.model === "drawn" && lit.from === "parts" && lit.program === "ready", `${lit.program} / ${lit.model} from ${lit.from}`);
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, "sculpture-claude.png"), lit.png);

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
