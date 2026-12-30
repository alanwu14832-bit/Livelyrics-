// End-to-end check of 音樂祭看板 (round 43) in a real browser, against a production server and this repo's
// Claude stub (scripts/claude-stub.cjs, started in-process here). Never calls the real API.
//
//   NEXT_DIST_DIR=.next-poster npm run build
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-poster LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:3469 \
//   NEXT_DIST_DIR=.next-poster npx next start -p 3402
//   BASE=http://localhost:3402 STUB_PORT=3469 SHOTS=/tmp/shots [PARTS=stage,panel,show,old,export,review] node scripts/e2e-poster.cjs
//
// Checks: a new song gets a poster and the stage prints it flat (one ground, sharp letters), another ground
// for the chorus, WebGL1 included, in every style; the panel's picks (style, inks, what is printed, one
// character, arrangement) are saved alone and shown, and a window that saves the plan leaves them; 電影感
// brings the design back untouched; a song from before the posters gets one with a press and keeps its
// design; the export draws the same frame twice, a line's rows come with the voice and the wall turns a
// plate with the bar while nobody sings (round 45); when a run let Claude make what is printed, Claude looks at
// the printed sheets once, may change the picks once, and is not asked again whatever the operator picks
// next (nor for a poster picked by hand); the page fits a 390 px screen.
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

const BASE = process.env.BASE || "http://localhost:3402";
const SHOTS = process.env.SHOTS || "";
const STUB_PORT = Number(process.env.STUB_PORT || 3469);
const REPO = path.resolve(__dirname, "..");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
const WAIT = 180_000;
/** which parts to run (software GL is slow: they can also run one by one) */
const PARTS = new Set((process.env.PARTS || "stage,panel,show,old,export,review").split(","));
const STYLES = ["print", "billboard", "labels", "collage", "matrix", "showtime", "wave", "concrete", "monolith"];

const results = [];
const problems = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}
const shot = async (page, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

async function api(method, url, body) {
  // the server composes on its one thread: a kept-alive connection may be dropped meanwhile
  const go = (left) =>
    fetch(BASE + url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }).catch((e) =>
      left ? new Promise((r) => setTimeout(r, 500)).then(() => go(left - 1)) : Promise.reject(e),
    );
  const res = await go(8);
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function makeSong(title = "夜雨未眠") {
  const form = new FormData();
  form.set("audio", new Blob([fs.readFileSync(path.join(REPO, "fixtures/demo-song.wav"))], { type: "audio/wav" }), "demo-song.wav");
  form.set("meta", JSON.stringify({ title, artist: "浮島樂團", duration: 73 }));
  form.set("analysis", "null");
  const created = await fetch(`${BASE}/api/projects`, { method: "POST", body: form });
  if (!created.ok) throw new Error(`create: ${created.status} ${await created.text()}`);
  const { id } = await created.json();
  const run = await fetch(`${BASE}/api/projects/${id}/process`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lyricsText: fs.readFileSync(path.join(REPO, "fixtures/demo-lyrics.lrc"), "utf8"), free: true }),
  });
  const text = await run.text();
  if (!/"type":"done"/.test(text)) throw new Error(`process did not finish: ${text.slice(-300)}`);
  return id;
}

const project = (id) => api("GET", `/api/projects/${id}`);
const poster = async (id) => (await project(id)).plan.poster;
const setPoster = async (id, change) => api("PATCH", `/api/projects/${id}`, { poster: { ...(await poster(id)), ...change } });

function watch(page, label) {
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on("console", (m) => {
    // software GL chatter (the LED safety readback) is not this feature's
    if (m.type() === "error" && !/GL Driver Message|READ-usage buffer|too many errors|WebGL/i.test(m.text())) problems.push(`[${label}] console: ${m.text().slice(0, 200)}`);
  });
}

/** The stage lab on a stored song at song time `t` (frozen clock): what the stage says it shows, and the frame. */
async function stageAt(page, id, t, extra = "") {
  await page.goto(`${BASE}/stage-lab?chrome=0&play=0&aq=0&safe=0&project=${id}&program=plan&t=${t}${extra}`, { waitUntil: "load", timeout: WAIT });
  await page.waitForFunction(() => document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-program") === "ready", null, { timeout: WAIT });
  // fonts arrive, the poster's own program compiles, software GL draws about one frame a second
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((r) => { let n = 0; const next = () => (++n > 9 ? r() : requestAnimationFrame(next)); requestAnimationFrame(next); })));
  await page.waitForTimeout(2500);
  const info = await page.evaluate(() => {
    const stage = document.querySelector("[data-stage-backend]");
    return { text: (document.querySelector("[data-type-layer]")?.textContent ?? "").trim(), backend: stage?.getAttribute("data-stage-backend") ?? null };
  });
  const png = await page.screenshot();
  return { ...info, png, ...(await inks(page, png)) };
}

/** The colour most of the frame has, how much of it, and how much its three commonest colours cover together. */
async function inks(page, png) {
  return page.evaluate(async (b64) => {
    const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const g = new OffscreenCanvas(bm.width, bm.height).getContext("2d");
    g.drawImage(bm, 0, 0);
    const d = g.getImageData(0, 0, bm.width, bm.height).data;
    const seen = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    const top = [...seen].sort((a, b) => b[1] - a[1]);
    const n = d.length / 4;
    const hex = (k) => `#${[(k >> 10) & 31, (k >> 5) & 31, k & 31].map((v) => ((v << 3) | (v >> 2)).toString(16).padStart(2, "0")).join("")}`;
    return { ground: hex(top[0][0]), share: top[0][1] / n, three: top.slice(0, 3).reduce((a, x) => a + x[1], 0) / n };
  }, png.toString("base64"));
}

/** How far two frames are apart (mean absolute difference of the channels). */
async function apart(page, a, b) {
  return page.evaluate(
    async ([x, y]) => {
      const read = async (b64) => {
        const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
        const g = new OffscreenCanvas(240, 135).getContext("2d", { willReadFrequently: true });
        g.drawImage(bm, 0, 0, 240, 135);
        return g.getImageData(0, 0, 240, 135).data;
      };
      const [p, q] = await Promise.all([read(x), read(y)]);
      let s = 0;
      for (let i = 0; i < p.length; i++) s += Math.abs(p[i] - q[i]);
      return s / p.length;
    },
    [a.toString("base64"), b.toString("base64")],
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

const panel = (page) => page.getByTestId("poster-panel");
/** Do `act`, then wait until the server holds a poster that satisfies `want`. */
async function saved(id, act, want) {
  await act();
  for (let i = 0; i < 120; i++) {
    const p = await poster(id).catch(() => null);
    if (p && want(p)) return p;
    await new Promise((r) => setTimeout(r, 250));
  }
  return poster(id);
}
const closeSheet = (page) => page.keyboard.press("Escape");

(async () => {
  const stub = createClaudeStub({ fallback: JSON.stringify({ seen: "（替身）", verdict: "keep", notes: "替身：看板成立。", poster: null }) });
  await stub.listen(STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const id = await makeSong();
    const first = await project(id);
    check("a new song is designed with a poster, switched on", first.plan.poster?.on === true && STYLES.includes(first.plan.poster.style), JSON.stringify(first.plan.poster));
    const small = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const lab = await small.newPage();
    watch(lab, "lab");
    const wide = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
    wide.setDefaultNavigationTimeout(90_000);
    const page = await wide.newPage();
    watch(page, "overview");

    // --- on the stage --------------------------------------------------------
    if (PARTS.has("stage")) {
      await setPoster(id, { style: "print", inks: "ember", subject: "umbrella", glyph: "", vary: 0 });
      const verse = await stageAt(lab, id, 16);
      // (a chorus trades its two grounds from line to line, and one of them is the verse's)
      let chorus = null;
      for (const t of [25, 27, 29, 31]) {
        chorus = await stageAt(lab, id, t);
        if (chorus.ground !== verse.ground) break;
      }
      await shot(lab, "poster-chorus");
      check("the verse is a flat print: the ground, its ink and the picture's", verse.three > 0.6 && verse.text.length > 0, `${verse.ground} ${(verse.share * 100).toFixed(0)}%, three inks ${(verse.three * 100).toFixed(0)}%`);
      check("the chorus stands on another ground, with the lyric on it", chorus.ground !== verse.ground && chorus.three > 0.6 && chorus.text.length > 0, `${verse.ground} → ${chorus.ground}, 「${chorus.text.slice(0, 14)}」`);
      const flat = [];
      for (const style of STYLES) {
        await setPoster(id, { style, inks: "ember", subject: "umbrella" });
        const f = await stageAt(lab, id, 27);
        if (SHOTS) fs.writeFileSync(path.join(SHOTS, `poster-${style}.png`), f.png);
        flat.push({ style, three: f.three, text: f.text });
      }
      // (concrete is stained, and a board's lamps have dark seams: fewer pixels share a colour)
      check("every style prints its sheet, with the words", flat.every((f) => f.text.length > 0 && f.three > (/concrete|matrix|showtime|collage/.test(f.style) ? 0.2 : 0.55)), flat.map((f) => `${f.style} ${(f.three * 100).toFixed(0)}%`).join(", "));
      await setPoster(id, { style: "print" });
      const old = await stageAt(lab, id, 27, "&gl=1");
      check("WebGL1 prints it too", old.backend === "webgl1" && old.three > 0.55, `${old.backend}, three inks ${(old.three * 100).toFixed(0)}%`);
    }

    // --- the panel -----------------------------------------------------------
    if (PARTS.has("panel")) {
      await setPoster(id, { style: "print", inks: "ember", subject: "umbrella", glyph: "", vary: 0, on: true });
      const design = (await project(id)).plan;
      const asked = stub.log().length;
      await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
      await panel(page).waitFor({ timeout: WAIT });
      const pictures = await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll('img[src^="/posters/"]')];
        for (const i of imgs) i.loading = "eager";
        await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
        return imgs.map((i) => i.naturalWidth);
      });
      check("the panel shows a picture of every style", pictures.length === STYLES.length && pictures.every((w) => w > 100), `${pictures.length} pictures`);
      await page.waitForFunction(() => document.querySelector("[data-testid=poster-still]"), null, { timeout: WAIT });
      check("…and this song in it", (await page.getByTestId("poster-still").count()) === 1);

      let p = await saved(id, () => page.getByTestId("poster-style-collage").click(), (x) => x.style === "collage");
      check("a style is saved, the rest of the poster stays", p.style === "collage" && p.inks === "ember" && p.subject === "umbrella");
      p = await saved(id, () => page.getByTestId("poster-inks-moss").click(), (x) => x.inks === "moss");
      check("an ink set is saved", p.inks === "moss" && p.style === "collage");
      check("一個字 is not offered where the picture stands in its place", (await page.getByTestId("poster-glyph").count()) === 0);
      await page.getByTestId("poster-subject-open").click();
      p = await saved(id, () => page.getByTestId("poster-subject-none").click(), (x) => x.subject === "none");
      await closeSheet(page);
      check("nothing printed: one character stands in", p.subject === "none" && (await page.getByTestId("poster-glyph").count()) === 1);
      p = await saved(id, () => page.getByTestId("poster-glyph").fill("雨"), (x) => x.glyph === "雨");
      check("the character is saved", p.glyph === "雨");
      p = await saved(id, () => page.getByTestId("poster-style-billboard").click(), (x) => x.style === "billboard");
      check("…and offered in every style while nothing is printed", (await page.getByTestId("poster-glyph").count()) === 1);
      // the console and the 排版 editor save their plan without the poster: the stored one stays
      const { poster: held, ...rest } = (await project(id)).plan;
      await api("PATCH", `/api/projects/${id}`, { plan: rest });
      check("a plan saved without a poster leaves the song's", JSON.stringify(await poster(id)) === JSON.stringify(held));
      const vary = p.vary;
      p = await saved(id, () => page.getByTestId("poster-vary").click(), (x) => x.vary !== vary);
      check("換一個排法 arranges it anew", p.vary !== vary && p.style === "billboard");
      // quick picks: the last one is what stays
      await page.getByTestId("poster-inks-teal").click();
      await page.getByTestId("poster-inks-show").click();
      p = await saved(id, () => page.getByTestId("poster-inks-taxi").click(), (x) => x.inks === "taxi");
      await page.waitForTimeout(1500);
      check("quick picks end on the last one", (await poster(id)).inks === "taxi");
      await shot(page, "poster-panel");

      // 電影感 and back
      p = await saved(id, () => panel(page).getByText("電影感", { exact: true }).first().click(), (x) => x.on === false);
      const under = (await project(id)).plan;
      const same = (a, b) => JSON.stringify({ ...a, poster: null }) === JSON.stringify({ ...b, poster: null });
      check("電影感 only switches the poster off: the design is what it was", p.on === false && p.style === "billboard" && same(design, under));
      const film = await stageAt(lab, id, 27);
      p = await saved(id, () => panel(page).getByText("音樂祭看板", { exact: true }).first().click(), (x) => x.on === true);
      const sheet = await stageAt(lab, id, 27);
      check("the wall follows the switch", film.three < sheet.three && (await apart(lab, film.png, sheet.png)) > 20, `three inks ${(film.three * 100).toFixed(0)}% → ${(sheet.three * 100).toFixed(0)}%`);
      check("none of it asked Claude", stub.log().length === asked, `${stub.log().length - asked} requests`);

      // a phone
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(800);
      const spill = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth - window.innerWidth,
        inside: [...document.querySelectorAll("[data-testid=poster-panel] :is(button, img, label, input)")].filter((e) => e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().right > window.innerWidth + 0.5).length,
      }));
      check("the page fits a 390 px screen", spill.page <= 0 && spill.inside === 0, JSON.stringify(spill));
      await panel(page).scrollIntoViewIfNeeded();
      await shot(page, "poster-panel-390");
      await page.setViewportSize({ width: 1280, height: 900 });

      // the console names what is on the wall
      const desk = await wide.newPage();
      watch(desk, "console");
      await desk.goto(`${BASE}/p/${id}`, { waitUntil: "load" });
      await desk.waitForFunction(() => /滿版大字/.test(document.body.textContent ?? ""), null, { timeout: WAIT }).catch(() => {});
      check("the console names the poster's style", /滿版大字/.test((await desk.textContent("body")) ?? ""));
      await shot(desk, "poster-console");
      await desk.close();
    }

    // --- a logo, an operator's override, a line of two sheets -------------------
    if (PARTS.has("show")) {
      await setPoster(id, { style: "print", inks: "ember", subject: "umbrella", glyph: "", vary: 0 });
      const bare = await stageAt(lab, id, 2);
      // a wide black logo on nothing
      const png = await lab.evaluate(() => {
        const c = document.createElement("canvas");
        c.width = 1200;
        c.height = 260;
        const g = c.getContext("2d");
        g.lineWidth = 30;
        g.strokeRect(20, 20, 220, 220);
        g.font = "900 200px sans-serif";
        g.fillText("TRAM", 300, 200);
        return c.toDataURL("image/png").split(",")[1];
      });
      const form = new FormData();
      form.set("file", new Blob([Buffer.from(png, "base64")], { type: "image/png" }), "logo.png");
      form.set("meta", JSON.stringify({ width: 1200, height: 260, name: "團徽", kind: "logo" }));
      const up = await fetch(`${BASE}/api/projects/${id}/assets`, { method: "POST", body: form });
      if (!up.ok) throw new Error(`logo: ${up.status} ${await up.text()}`);
      const logo = (await project(id)).assets.at(-1);
      const plan = (await project(id)).plan;
      const sections = plan.sections.map((s, i) => (i === 0 ? { ...s, media: { assetId: logo.id, treatment: "full", fit: "contain", opacity: 0.9, blend: "screen" } } : s));
      await api("PATCH", `/api/projects/${id}`, { plan: { ...plan, sections } });
      const marked = await stageAt(lab, id, 2);
      await shot(lab, "poster-logo");
      check("the band's logo is printed whole in flat ink on the flat ground", marked.share > 0.7 && marked.share < 0.99 && marked.three > 0.97 && (await apart(lab, bare.png, marked.png)) > 5, `ground ${(marked.share * 100).toFixed(0)}%, three inks ${(marked.three * 100).toFixed(0)}%`);
      await api("PATCH", `/api/projects/${id}`, { plan });

      const desk = await wide.newPage();
      watch(desk, "override");
      await desk.goto(`${BASE}/p/${id}`, { waitUntil: "load" });
      const wall = desk.locator("[data-stage-backend]").first();
      await desk.waitForFunction(() => document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-program") === "ready", null, { timeout: WAIT });
      const seen = async () => {
        await desk.waitForTimeout(5000);
        const png = await wall.screenshot();
        return { ...(await inks(desk, png)), png };
      };
      const sheet = await seen();
      await desk.keyboard.press("1");
      const scene = await seen();
      await shot(desk, "poster-override");
      // (how much three colours cover says nothing here: a dark scene is hardly more than three itself)
      const off = await apart(desk, sheet.png, scene.png);
      check("a scene on the number keys takes the poster off the wall", (await wall.getAttribute("data-scene-program")) !== "ready" && scene.ground !== sheet.ground && off > 20, `${await wall.getAttribute("data-scene-program")}, ${sheet.ground} → ${scene.ground}, ${off.toFixed(1)} apart`);
      await desk.keyboard.press("0");
      const again = await seen();
      check("…and 0 puts it back", (await wall.getAttribute("data-scene-program")) === "ready" && Math.abs(again.three - sheet.three) < 0.1 && again.ground === sheet.ground, `${again.ground}, three inks ${(again.three * 100).toFixed(0)}%`);
      await desk.close();

      await setPoster(id, { style: "billboard" });
      const { lyrics } = await project(id);
      const long = "如果思念是一場雨 我願淋成一片海";
      await api("PATCH", `/api/projects/${id}`, { lyrics: { ...lyrics, lines: lyrics.lines.map((l) => (l.start === 28 ? { ...l, text: long } : l)) } });
      const set = await wide.newPage();
      watch(set, "type");
      await set.goto(`${BASE}/p/${id}/type`, { waitUntil: "load" });
      await set.getByTestId("line-row").filter({ hasText: "如果思念" }).first().click();
      await set.getByTestId("line-sheets").waitFor({ timeout: WAIT });
      const look = async () => {
        await set.waitForTimeout(4000);
        return set.getByTestId("type-preview").locator("[data-stage-backend]").first().screenshot();
      };
      const one = await look();
      await set.getByTestId("line-sheets").getByText("第二張").click();
      const two = await look();
      await shot(set, "poster-two-sheets");
      await set.getByTestId("line-sheets").getByText("第一張").click();
      const back = await look();
      const [turned, returned] = [await apart(set, one, two), await apart(set, one, back)];
      check("排版: a line of two sheets says so, and shows either", turned > 5 && returned < turned / 4, `second ${turned.toFixed(1)}, first again ${returned.toFixed(1)}`);
      // its rows come with the voice while it plays; stopped in the middle of them, the preview is the whole sheet again
      await set.getByRole("button", { name: "從這句播放" }).click();
      await set.getByRole("button", { name: "停止" }).waitFor({ timeout: WAIT });
      await set.waitForTimeout(2000);
      await set.getByRole("button", { name: "停止" }).click();
      const stopped = await apart(set, back, await look());
      await shot(set, "poster-type-stopped");
      check("…and played and stopped again, all of its words are there", stopped < turned / 4, `${stopped.toFixed(1)} from the settled one`);
      await set.close();
      await api("PATCH", `/api/projects/${id}`, { lyrics });
    }

    // --- a song from before there were posters ---------------------------------
    if (PARTS.has("old")) {
      const before = await makeSong("舊歌");
      const { plan } = await project(before);
      await api("PATCH", `/api/projects/${before}`, { plan: { ...plan, poster: null } });
      const kept = (await project(before)).plan;
      check("a stored design without a poster stays without", !kept.poster);
      await page.goto(`${BASE}/p/${before}/process`, { waitUntil: "networkidle" });
      await panel(page).waitFor({ timeout: WAIT });
      check("it shows 電影感", (await panel(page).getAttribute("data-look")) === "cinema");
      const p = await saved(before, () => panel(page).getByText("音樂祭看板", { exact: true }).first().click(), (x) => x?.on === true);
      await page.waitForFunction(() => document.querySelector("[data-testid=poster-panel]")?.getAttribute("data-look") === "poster", null, { timeout: 60_000 }).catch(() => {});
      const now = (await project(before)).plan;
      check("one press gives it a poster, and the page shows it", p?.on === true && (await panel(page).getAttribute("data-look")) === "poster", `${p?.style}/${p?.inks}`);
      check("its design is untouched", JSON.stringify({ ...now, poster: null }) === JSON.stringify({ ...kept, poster: null }));
    }

    // --- the export ------------------------------------------------------------
    if (PARTS.has("export")) {
      await setPoster(id, { style: "print", inks: "sky", subject: "umbrella", glyph: "", vary: 0, on: true });
      // (the line looked at below gets a loud row and a small one after it, whatever the design and another part made of its words)
      const { plan, lyrics } = await project(id);
      const line = lyrics.lines.find((l) => l.start === 28);
      const typed = plan.typeSystem.lines.map((l) => (l.lineId === line.id ? { ...l, edit: { ...l.edit, emphasis: ["心跳"] } } : l));
      await api("PATCH", `/api/projects/${id}`, { plan: { ...plan, typeSystem: { ...plan.typeSystem, lines: typed } } });
      await page.goto(`${BASE}/p/${id}/export`, { waitUntil: "networkidle" });
      const a = await exportFrame(page, "0:27.00");
      const between = await exportFrame(page, "0:16.00");
      const b = await exportFrame(page, "0:27.00");
      const look = await inks(page, a);
      check("the export prints the sheet", look.three > 0.6, `${look.ground}, three inks ${(look.three * 100).toFixed(0)}%`);
      check("the same moment is the same frame, whatever was drawn between", (await apart(page, a, b)) < 0.02 && (await apart(page, a, between)) > 10);
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "poster-export.png"), a);
      // round 45: a sheet's rows come with the voice (「把心跳交給這個晚上」 is sung from 28 to 32 s), and while
      // nobody sings the wall turns a plate with the song's bars (the intro: one from 0, the next from 4 s)
      const early = await exportFrame(page, "0:28.15");
      const late = await exportFrame(page, "0:31.50");
      const [few, all] = [await inks(page, early), await inks(page, late)];
      check("a line's rows come up one after the other: the sheet has more on it once it is sung", few.ground === all.ground && few.share > all.share + 0.01 && (await apart(page, early, late)) > 1, `${few.ground} ${(few.share * 100).toFixed(1)}% → ${all.ground} ${(all.share * 100).toFixed(1)}%`);
      const first = await exportFrame(page, "0:02.00");
      const second = await exportFrame(page, "0:05.50");
      const turned = await apart(page, first, second);
      check("while nothing is sung the wall is another plate after the bar", turned > 4, `the frames are ${turned.toFixed(1)} apart`);
      if (SHOTS) for (const [name, png] of [["rows-early", early], ["rows-late", late], ["plate-0", first], ["plate-1", second]]) fs.writeFileSync(path.join(SHOTS, `poster-${name}.png`), png);
    }

    // --- 看成品 ------------------------------------------------------------------
    if (PARTS.has("review")) {
      const seen = await makeSong("給 Claude 看的歌");
      const made = await project(seen);
      await api("PATCH", `/api/projects/${seen}`, { poster: { ...made.plan.poster, style: "print", inks: "ember", subject: "umbrella", glyph: "", vary: 0, on: true } });
      const start = stub.log().length;
      await page.goto(`${BASE}/p/${seen}/process`, { waitUntil: "load" });
      await page.waitForFunction(() => document.querySelector("[data-testid=poster-still]"), null, { timeout: WAIT });
      await page.waitForTimeout(6000);
      check("a poster nobody asked Claude for is not looked at on its own", stub.log().length === start, `${stub.log().length - start} requests`);
      await page.goto("about:blank");
      // Claude builds what is printed: that sheet is looked at once on its own
      const lighthouse = { name: "燈塔", materials: { wall: { color: "ink", kind: "matte", tone: 0.9 }, dark: { color: "pri", kind: "matte", tone: 0.08 } }, parts: [{ shape: "cylinder", mat: "wall", r: 0.5, top: 0.34, h: 2.2 }, { shape: "box", mat: "dark", size: [0.9, 0.4, 0.9], at: [0, 2.4, 0] }] };
      stub.queue({ text: JSON.stringify({ sculpture: JSON.stringify(lighthouse), concept: "一座燈塔。", poster: null }) });
      const run = await fetch(`${BASE}/api/projects/${seen}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ steps: ["scene"], instruction: "做一座燈塔" }) });
      const told = await run.text();
      const built = (await project(seen)).plan;
      check("「做一座燈塔」: Claude builds it, and the poster prints it", /"type":"done"/.test(told) && built.poster.subject === "own" && built.sceneProgram.sculpture?.data?.name === "燈塔" && built.poster.inks === "ember", `${built.poster.subject}, ${built.sceneProgram.sculpture?.data?.name ?? "no model"}`);
      const asked = stub.log().length;
      stub.queue({ text: JSON.stringify({ seen: "橘色底、黑字，一座燈塔。", verdict: "revise", notes: "換成海與珊瑚，比較像這首歌。", poster: { style: "print", inks: "teal", subject: "own", vary: 4 } }), delayMs: 4000 });
      await page.goto(`${BASE}/p/${seen}/process`, { waitUntil: "load" });
      await page.waitForFunction(() => document.querySelector("[data-testid=poster-review]")?.getAttribute("data-review-phase") === "sending", null, { timeout: 420_000 });
      check("while Claude looks, the picks wait", await page.getByTestId("poster-style-collage").locator("input").isDisabled());
      await page.waitForFunction(() => document.querySelector("[data-testid=poster-review]")?.getAttribute("data-review-verdict") === "revised", null, { timeout: 120_000 });
      const after = (await project(seen)).plan;
      const request = stub.log()[asked];
      check("Claude saw printed frames, and nothing of the design's code", request?.images.length >= 1 && /音樂祭看板/.test(request.system) && !/vec3 scene/.test(request.prompt), `${request?.images.length} frames`);
      check("its change is applied and said", after.poster.inks === "teal" && after.poster.vary === 4 && /海與珊瑚/.test((await page.getByTestId("poster-review").textContent()) ?? ""));
      await shot(page, "poster-review");
      await saved(seen, () => page.getByTestId("poster-inks-moss").click(), (x) => x.inks === "moss");
      await saved(seen, () => page.getByTestId("poster-style-collage").click(), (x) => x.style === "collage");
      await page.reload({ waitUntil: "load" });
      await page.waitForFunction(() => document.querySelector("[data-testid=poster-still]"), null, { timeout: WAIT });
      await page.waitForTimeout(6000);
      check("nobody pays for another look, whatever is picked next", stub.log().length === asked + 1, `${stub.log().length - asked} requests`);
      check("the button can still ask", await page.getByTestId("poster-review-ask").isEnabled());
    }

    check("no page errors", problems.length === 0, problems.slice(0, 5).join(" | "));
  } finally {
    await browser.close();
    await stub.close?.();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
