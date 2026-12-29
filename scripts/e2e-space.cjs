// End-to-end check of 立體空間 (round 40) in a real browser against a running server. No AI service.
//
//   NEXT_DIST_DIR=.next-space npm run build
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-space LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   NEXT_DIST_DIR=.next-space npx next start -p 3401
//   BASE=http://localhost:3401 SHOTS=/tmp/shots node scripts/e2e-space.cjs
//
// Checks: 「要有立體空間感」 in 重新產生畫面 on the design overview swaps the song's picture for one of the four
// places, pressed again for another one, and 「平面」 for a drawn one; each place compiles on the GPU, is lit
// more in the chorus than in the verse and moves; the finish is on; the export draws the same frame twice.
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

const BASE = process.env.BASE || "http://localhost:3401";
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

/** The stage lab on a stored song at song time `t` (frozen clock): what the type layer says it shows, the loaded web faces, and the frame. */
async function stageAt(page, id, t, extra = "") {
  // (the page reads the first of two values: another program takes the place of the song's own)
  const q = new URLSearchParams(`chrome=0&play=0&aq=0&project=${id}&program=plan&t=${t}`);
  for (const [k, v] of new URLSearchParams(extra)) q.set(k, v);
  await page.goto(`${BASE}/stage-lab?${q}`, { waitUntil: "load", timeout: WAIT });
  await page.waitForFunction(
    () => {
      const e = document.querySelector("[data-stage-backend]");
      return e && e.getAttribute("data-stage-backend") && e.getAttribute("data-scene-program") !== "pending";
    },
    null,
    { timeout: WAIT },
  );
  await page.waitForTimeout(5000);
  const info = await page.evaluate(() => {
    const el = document.querySelector("[data-type-layer]");
    return {
      text: (el?.textContent ?? "").trim(),
      recipe: el?.getAttribute("data-recipe") ?? null,
      line: el?.getAttribute("data-line") ?? null,
      program: document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-program") ?? null,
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

/**
 * How far the page's picture gets from `first` with the song standing still, looked at until that is `enough`. (The
 * picture's own clock goes by the frames drawn since the page was opened: two pages opened one after the other say
 * nothing about it, and a slow browser needs longer.)
 */
async function movedOn(page, first, enough) {
  let moved = { changed: 0, mean: 0 };
  for (let i = 0; i < 20 && moved.mean <= enough; i++) {
    await page.waitForTimeout(2000);
    moved = await difference(page, first, await page.screenshot(), 6);
  }
  return moved;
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

async function exportPage(context, id) {
  for (const p of context.pages()) await p.goto("about:blank").catch(() => {});
  const page = await context.newPage();
  watch(page, "export");
  await page.goto(`${BASE}/p/${id}/export`, { waitUntil: "networkidle" });
  await page.waitForSelector("#preview-time", { timeout: 60_000 });
  return page;
}


const PLACES = ["hall", "gate", "spheres", "blocks"];
const formOf = async (id) => (await api("GET", `/api/projects/${id}`)).plan.sceneProgram.recipe.split("/")[0];

async function meanLuma(page, png) {
  return page.evaluate(async (b64) => {
    const bm = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const c = new OffscreenCanvas(bm.width, bm.height);
    const g = c.getContext("2d");
    g.drawImage(bm, 0, 0);
    const d = g.getImageData(0, 0, bm.width, bm.height).data;
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return s / (d.length / 4);
  }, png.toString("base64"));
}

/** 重新產生畫面 on the design overview with an instruction (a suggestion is pressed when it is one); the new recipe's form. */
async function regenerate(page, id, text, suggestion) {
  const before = (await api("GET", `/api/projects/${id}`)).plan.sceneProgram.recipe;
  await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
  const open = page.getByTestId("scene-regenerate");
  await open.waitFor({ timeout: WAIT });
  await open.click();
  if (suggestion) await page.getByRole("button", { name: text, exact: true }).click();
  else await page.getByLabel("畫面指示").fill(text);
  await page.getByTestId("scene-regenerate-go").click();
  for (let i = 0; i < 240; i++) {
    const p = await api("GET", `/api/projects/${id}`);
    if (p.status === "ready" && p.plan.sceneProgram.recipe !== before) return p.plan.sceneProgram.recipe.split("/")[0];
    await page.waitForTimeout(500);
  }
  throw new Error("the picture was not regenerated");
}

(async () => {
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

    const first = await regenerate(page, id, "要有立體空間感", true);
    check("「要有立體空間感」 draws one of the four places", PLACES.includes(first), first);
    const second = await regenerate(page, id, "要有立體空間感", true);
    check("pressed again, another place", PLACES.includes(second) && second !== first, `${first} → ${second}`);
    const shown = await stageAt(lab, id, 34);
    check("the song's new picture is what the stage draws, with the finish on", shown.program === "ready" && shown.finish === "on", `${shown.program} / ${shown.finish}`);

    for (const form of PLACES) {
      const q = `&program=composer:${form}&lyrics=0`;
      const verse = await stageAt(lab, id, 14, q);
      const chorus = await stageAt(lab, id, 34, q);
      const moved = await movedOn(lab, chorus.png, 0.8);
      const [v, c] = [await meanLuma(lab, verse.png), await meanLuma(lab, chorus.png)];
      check(`${form}: compiles, opens in the chorus, and moves`, verse.program === "ready" && chorus.program === "ready" && c > v * 1.4 && c < 130 && moved.mean > 0.8, `luma ${v.toFixed(1)} → ${c.toFixed(1)}, moved ${moved.mean.toFixed(2)}`);
      if (SHOTS) {
        fs.mkdirSync(SHOTS, { recursive: true });
        fs.writeFileSync(path.join(SHOTS, `space-${form}.png`), chorus.png);
      }
    }

    if (process.env.SKIP_EXPORT !== "1") {
      const exp = await exportPage(wide, id);
      const a = await exportFrame(exp, "0:34.00");
      const b = await exportFrame(exp, "0:34.00");
      const same = await difference(exp, a, b);
      check("the export draws the place, the same frame twice", same.changed === 0 && (await meanLuma(exp, a)) > 4, fmt(same));
      await exp.close();
    }

    const flatPage = await wide.newPage();
    watch(flatPage, "overview");
    const flat = await regenerate(flatPage, id, "平面一點", false);
    check("「平面」 goes back to a drawn picture", !PLACES.includes(flat) && flat === (await formOf(id)), flat);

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
