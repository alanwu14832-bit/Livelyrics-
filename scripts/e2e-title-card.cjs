// End-to-end check of 歌名字卡 and the round 38 display faces in a real browser against a running
// server. No AI service is involved: the card is drawn by the app with real fonts.
//
//   NEXT_DIST_DIR=.next-card npm run build
//   LRCLIB_STUB_PORT=3495 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-card LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3495/lrclib/api NEXT_DIST_DIR=.next-card npx next start -p 3394
//   BASE=http://localhost:3394 SHOTS=/tmp/shots node scripts/e2e-title-card.cjs
//
// Checks: a new song shows no card; 「歌名字卡」 in the console's output settings stores
// output.titleCard and says when the card shows; on stage the card is the title (the type layer's own
// text, recipe title-card) inside its window only, gone before the first sung line, which then shows
// as before; the card changes the frame; the export's offline renderer draws it too; each of the five
// display faces loads and draws the card when the song's type system names it; turning the switch off
// removes the stored value. (SKIP_EXPORT=1 leaves out the export frames, the slow part under software GL.)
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

const BASE = process.env.BASE || "http://localhost:3394";
const SHOTS = process.env.SHOTS || "";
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
const FACES = [
  ["wdxl-lubrifont-tc", /Lubrifont/i],
  ["lxgw-marker-gothic", /Marker.?Gothic/i],
  ["chiron-goround-tc", /GoRound/i],
  ["chocolate-classical-sans", /Chocolate/i],
  ["uoq-mun-then-khung", /UoqMun/i],
];

async function api(method, url, body) {
  const res = await fetch(BASE + url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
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
  const run = await fetch(`${BASE}/api/projects/${project.id}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lyricsText: lrc }) });
  const text = await run.text();
  if (!/"type":"done"/.test(text)) throw new Error(`process did not finish: ${text.slice(-300)}`);
  return project.id;
}

function watch(page, label) {
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on("console", (m) => {
    // software GL chatter (the LED safety readback) is not this feature's
    if (m.type() === "error" && !/GL Driver Message|READ-usage buffer|too many errors|WebGL/i.test(m.text())) problems.push(`[${label}] console: ${m.text().slice(0, 200)}`);
  });
}

/**
 * Two loads of one moment are the same picture only when the stage is frozen: with the song merely stopped the scene goes
 * on drifting by its own clock, and how far it has come after five seconds depends on how busy the machine is.
 */
const STILL = "&freeze=1";

/** The stage lab on a stored song at song time `t` (frozen clock): what the type layer says it shows, the loaded web faces, and the frame. */
/** `face`: a typeface this frame needs, which is waited for (its files take a while on a busy machine). */
async function stageAt(page, id, t, extra = "", face = null) {
  await page.goto(`${BASE}/stage-lab?chrome=0&play=0&aq=0&project=${id}&program=plan&t=${t}${extra}`, { waitUntil: "load", timeout: WAIT });
  await page.waitForFunction(
    () => {
      const e = document.querySelector("[data-stage-backend]");
      return e && e.getAttribute("data-stage-backend") && e.getAttribute("data-scene-program") !== "pending";
    },
    null,
    { timeout: WAIT },
  );
  if (face) {
    const there = (source) => [...document.fonts].some((f) => f.status === "loaded" && new RegExp(source, "i").test(f.family));
    await page.waitForFunction(there, face.source, { timeout: 60_000 }).catch(() => {});
  }
  await page.waitForTimeout(5000);
  const info = await page.evaluate(() => {
    const el = document.querySelector("[data-type-layer]");
    return {
      text: (el?.textContent ?? "").trim(),
      recipe: el?.getAttribute("data-recipe") ?? null,
      line: el?.getAttribute("data-line") ?? null,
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


(async () => {
  const browser = await chromium.launch({ args: ARGS });
  try {
    const id = await makeSong();
    const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const lab = await context.newPage();
    watch(lab, "lab");

    // --- 1. a new song: no card
    const made = await api("GET", `/api/projects/${id}`);
    check("a new song has no 歌名字卡 (nothing stored)", made.output?.titleCard === undefined, JSON.stringify(made.output?.titleCard));
    const bare = await stageAt(lab, id, 4, STILL);
    check("in the intro the stage shows no words", bare.text === "" && bare.line == null, `text=「${bare.text}」`);
    // two loads of the same frame differ by the scene's grain: every difference below is judged against that
    const noise = (await difference(lab, bare.png, (await stageAt(lab, id, 4, STILL)).png)).mean;

    // --- 2. the console's switch
    const consoleContext = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    consoleContext.setDefaultNavigationTimeout(90000);
    const cp = await consoleContext.newPage();
    watch(cp, "console");
    await cp.goto(`${BASE}/p/${id}`, { waitUntil: "networkidle" });
    await cp.waitForSelector('section[aria-label="時間軸"] canvas', { timeout: 60000 });
    await cp.getByRole("tab", { name: "控制" }).click();
    const sw = cp.locator("[data-output-title-card]");
    await sw.waitFor({ timeout: WAIT });
    const note = cp.locator("[data-output-title-card-note]");
    check("輸出設定 shows 歌名字卡, off, and says what it is", (await sw.getAttribute("aria-checked")) === "false" && ((await note.textContent()) ?? "").includes("前奏時顯示歌名與團名"), (await note.textContent()) ?? "");
    await sw.scrollIntoViewIfNeeded();
    await sw.click();
    await cp.waitForFunction(() => document.querySelector("[data-output-title-card]")?.getAttribute("aria-checked") === "true", null, { timeout: WAIT });
    let stored;
    for (let i = 0; i < 40; i++) {
      stored = (await api("GET", `/api/projects/${id}`)).output?.titleCard;
      if (stored === true) break;
      await cp.waitForTimeout(250);
    }
    check("turning it on stores output.titleCard = true", stored === true, JSON.stringify(stored));
    const onNote = (await note.textContent()) ?? "";
    check("the switch says when the card shows and what it says", /0:00 到 0:07/.test(onNote) && onNote.includes(`「${TITLE}」`) && onNote.includes(`「${ARTIST}」`), onNote);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      await cp.screenshot({ path: path.join(SHOTS, "card-01-console.jpg"), type: "jpeg", quality: 88 });
    }

    // --- 3. on stage: the title, inside its window only
    const card = await stageAt(lab, id, 4, STILL);
    check("in the intro the stage shows the title as a title card", card.text === TITLE && card.recipe === "title-card" && card.line === "-1", `text=「${card.text}」 recipe=${card.recipe} line=${card.line}`);
    const d = await difference(lab, bare.png, card.png);
    check("the card is drawn: the frame differs from the bare intro, well beyond the frame-to-frame noise", d.mean > Math.max(1, 2 * noise), `${fmt(d)}, noise ${noise.toFixed(3)}`);
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, "card-02-stage.png"), card.png);
    const early = await stageAt(lab, id, 0.3);
    check("before its entrance there is no card", early.text === "", `text=「${early.text}」`);
    const late = await stageAt(lab, id, 7.5);
    check("it has left before the first sung line (first line at 8 s)", late.text === "", `text=「${late.text}」`);
    const sung = await stageAt(lab, id, 10);
    check("the first sung line then shows as before", sung.line === "0" && sung.text.length > 0 && sung.text !== TITLE && sung.recipe !== null, `line=${sung.line} text=「${sung.text}」`);
    const hidden = await stageAt(lab, id, 4, `&lyrics=0${STILL}`);
    const hid = await difference(lab, bare.png, hidden.png);
    check("with the lyrics switched off the card is not drawn either", hid.mean < (noise + d.mean) / 2, `${fmt(hid)}, noise ${noise.toFixed(3)}`);

    // --- 4. the export's offline renderer draws it
    if (process.env.SKIP_EXPORT !== "1") {
      const exp = await exportPage(consoleContext, id);
      const withCard = await exportFrame(exp, "0:04.00");
      const again = await exportFrame(exp, "0:04.00");
      await api("PATCH", `/api/projects/${id}`, { output: { titleCard: false } });
      const exp2 = await exportPage(consoleContext, id);
      const without = await exportFrame(exp2, "0:04.00");
      await api("PATCH", `/api/projects/${id}`, { output: { titleCard: true } });
      const same = await difference(exp2, withCard, again);
      const moved = await difference(exp2, without, withCard);
      check("the export renders the same frame twice", same.changed === 0, fmt(same));
      check("the export's frame in the intro carries the card", moved.changed > 0.004, fmt(moved));
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "card-03-export.png"), withCard);
      await exp2.close();
    }

    // --- 5. the five display faces: named by the song's type system, loaded, and drawing the card
    const plan = (await api("GET", `/api/projects/${id}`)).plan;
    const calm = (await difference(lab, card.png, (await stageAt(lab, id, 4, STILL)).png, 6)).mean;
    let previous = card.png;
    for (const [font, family] of FACES) {
      await api("PATCH", `/api/projects/${id}`, { plan: { ...plan, typeSystem: { ...plan.typeSystem, fonts: { ...plan.typeSystem.fonts, cjk: font } } } });
      const shown = await stageAt(lab, id, 4, STILL, family);
      const loaded = shown.faces.filter((f) => family.test(f));
      const changed = await difference(lab, previous, shown.png, 6);
      check(`${font}: the face is loaded and the card is redrawn in it`, shown.text === TITLE && loaded.length > 0 && changed.mean > 1.5 * calm, `${loaded[0] ?? "not loaded"}, ${fmt(changed)}, noise ${calm.toFixed(3)}`);
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, `card-font-${font}.png`), shown.png);
      previous = shown.png;
    }
    await api("PATCH", `/api/projects/${id}`, { plan });
    const refused = await fetch(`${BASE}/api/projects/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan: { ...plan, typeSystem: { ...plan.typeSystem, fonts: { ...plan.typeSystem.fonts, cjk: "comic-sans" } } } }) });
    const after = (await api("GET", `/api/projects/${id}`)).plan.typeSystem.fonts.cjk;
    check("a font id that is not in the registry never reaches the stage", refused.status === 400 || after !== "comic-sans", `status=${refused.status} stored=${after}`);

    // --- 6. off again: the stored value goes, and a reload keeps the choice
    // (the export helper parks the context's other pages, so the console is opened again: a fresh load of the stored choice)
    await cp.bringToFront();
    await cp.goto(`${BASE}/p/${id}`, { waitUntil: "networkidle" });
    await cp.waitForSelector('section[aria-label="時間軸"] canvas', { timeout: 60000 });
    await cp.getByRole("tab", { name: "控制" }).click();
    await cp.locator("[data-output-title-card]").waitFor({ timeout: WAIT });
    check("the choice survives a reload", (await cp.locator("[data-output-title-card]").getAttribute("aria-checked")) === "true");
    await cp.locator("[data-output-title-card]").scrollIntoViewIfNeeded();
    await cp.locator("[data-output-title-card]").click();
    for (let i = 0; i < 40; i++) {
      stored = (await api("GET", `/api/projects/${id}`)).output?.titleCard;
      if (stored !== true) break;
      await cp.waitForTimeout(250);
    }
    check("turning it off removes the stored value", stored === undefined, JSON.stringify(stored));
    const off = await stageAt(lab, id, 4);
    check("and the intro is bare again", off.text === "", `text=「${off.text}」`);

    check("no browser error", problems.length === 0, problems.slice(0, 3).join(" | "));
  } catch (e) {
    check("the run completed", false, e && e.stack ? e.stack.split("\n").slice(0, 3).join(" ") : String(e));
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
