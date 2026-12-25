// End-to-end check of 場地模擬 (/p/[id]/venue) in a real browser against a running server.
//
//   NEXT_DIST_DIR=.next-venue npm run build
//   LRCLIB_STUB_PORT=3495 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-venue LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3495/lrclib/api NEXT_DIST_DIR=.next-venue npx next start -p 3394
//   BASE=http://localhost:3394 SHOTS=/tmp/shots node scripts/e2e-venue.cjs
//
// Checks: the design overview links to the simulator; the hall draws and the song's real stage is
// laid on the screen (the live StageView under a hole in the hall's canvas, moved by the camera);
// the readout orders the seats by distance; a click on the plan moves the viewer; house lights wash a
// projected picture out and an LED wall far less; the panel says which numbers are sourced and which
// are estimates, and that the house projector gives the picture 1024 pixels; the song plays; the
// page fits a 390 px screen.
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

async function makeSong(title) {
  const wav = fs.readFileSync(path.join(REPO, "fixtures/demo-song.wav"));
  const lrc = fs.readFileSync(path.join(REPO, "fixtures/demo-lyrics.lrc"), "utf8");
  const form = new FormData();
  form.set("audio", new Blob([wav], { type: "audio/wav" }), "demo-song.wav");
  form.set("meta", JSON.stringify({ title, artist: "測試樂團", duration: 73 }));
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

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: "jpeg", quality: 88 });
}

const frames = (page) => page.evaluate(() => Number(document.querySelector("[data-venue-canvas]")?.dataset.frames ?? 0));
const distance = async (page) => Number(/距離畫面 ([\d.]+) m/.exec(await page.locator("[data-venue-readout]").innerText())?.[1] ?? NaN);

/** The camera has settled when the stage element's matrix stops changing. */
async function settle(page) {
  let last = "";
  for (let i = 0; i < 40; i++) {
    const now = await page.locator("[data-venue-stage]").evaluate((e) => e.style.transform);
    if (now && now === last) return;
    last = now;
    await page.waitForTimeout(350);
  }
}

/** Mean luma (0..255) of the middle of the picture as it is on the page: a screenshot of the middle half of the stage element's box. */
async function pictureLuma(page) {
  const box = await page.locator("[data-venue-stage]").evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width * 0.25, y: r.top + r.height * 0.25, width: r.width * 0.5, height: r.height * 0.5 };
  });
  const png = await page.screenshot({ clip: box });
  return page.evaluate(async (b64) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    const g = c.getContext("2d");
    g.drawImage(bitmap, 0, 0);
    const d = g.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let sum = 0;
    let lit = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      sum += l;
      if (l > 24) lit++;
    }
    return { mean: sum / (d.length / 4), lit: lit / (d.length / 4), darkest: Math.min(...Array.from({ length: d.length / 4 }, (_, i) => d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2])) / 3 };
  }, png.toString("base64"));
}

(async () => {
  const browser = await chromium.launch({ args: ARGS });
  try {
    const id = await makeSong("場地模擬之歌");
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    watch(page, "venue");

    // --- 1. the way in
    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    const link = page.locator("[data-venue-link]");
    await link.waitFor({ timeout: WAIT });
    check("the design overview links to 場地模擬", (await link.getAttribute("href")) === `/p/${id}/venue` && ((await link.textContent()) ?? "").includes("場地模擬"));
    await link.click();
    await page.waitForURL(`**/p/${id}/venue`, { timeout: WAIT });
    await page.waitForSelector("[data-venue-canvas]", { timeout: WAIT });
    await page.waitForFunction(() => Number(document.querySelector("[data-venue-canvas]")?.dataset.frames ?? 0) > 3, null, { timeout: WAIT });

    // --- 2. the hall draws, and the real stage is on the screen
    const f0 = await frames(page);
    await page.waitForTimeout(2500);
    check("the hall keeps drawing", (await frames(page)) > f0);
    await page.waitForFunction(() => document.querySelector("[data-venue-stage] [data-stage-backend]")?.getAttribute("data-stage-backend"), null, { timeout: WAIT });
    await settle(page);
    const holder = await page.locator("[data-venue-stage]").evaluate((e) => ({ transform: e.style.transform.slice(0, 9), visibility: e.style.visibility, w: e.clientWidth, h: e.clientHeight, backend: e.querySelector("[data-stage-backend]")?.getAttribute("data-stage-backend") }));
    check("the song's live stage is laid on the screen with the camera's matrix", holder.transform === "matrix3d(" && holder.visibility === "visible" && !!holder.backend && holder.backend !== "fallback", JSON.stringify(holder));
    check("the stage is as many pixels wide as the house projector gives a 16:9 picture", holder.w === 1024 && holder.h === 576, `${holder.w} × ${holder.h}`);
    await page.waitForTimeout(4000);
    const dark = await pictureLuma(page);
    check("the picture shows through the hall where the screen is", dark.lit > 0.03 && dark.mean > 3, `mean ${dark.mean.toFixed(1)}, lit ${(dark.lit * 100).toFixed(1)}%`);
    await shot(page, "venue-01-middle");

    // --- 3. the seats
    const middle = await distance(page);
    await page.locator('[data-venue-view="front"]').click();
    await settle(page);
    const front = await distance(page);
    await shot(page, "venue-02-front");
    await page.locator('[data-venue-view="back"]').click();
    await settle(page);
    const back = await distance(page);
    const backText = await page.locator("[data-venue-readout]").innerText();
    await shot(page, "venue-03-back");
    check("the readout orders the seats by their distance to the picture", front < middle && middle < back && front > 3 && back < 25, `第一排 ${front} m，中段 ${middle} m，最後一排 ${back} m`);
    check("it says how the picture reads from there", /畫面高的 [\d.]+ 倍/.test(backText) && /字/.test(backText) && /舒適字高至少 \d+ cm/.test(backText), backText.replace(/\s+/g, " "));
    await page.locator('[data-venue-view="overview"]').click();
    await settle(page);
    await page.waitForTimeout(1500);
    await shot(page, "venue-04-overview");
    await page.locator('[data-venue-view="stage"]').click();
    await settle(page);
    check("on the stage the readout says so", (await page.locator("[data-venue-readout]").innerText()).includes("站在舞台上"));
    await shot(page, "venue-05-from-stage");

    // --- 4. a click on the plan moves the viewer
    const map = page.locator("[data-venue-map]");
    const mapBox = await map.boundingBox();
    await map.click({ position: { x: mapBox.width * 0.5, y: mapBox.height * 0.62 } });
    await settle(page);
    const picked = await distance(page);
    const pressed = await page.locator("[data-venue-view][aria-pressed='true']").count();
    check("a click on the plan sits the viewer there", Number.isFinite(picked) && Math.abs(picked - back) > 0.5 && pressed === 0, `${picked} m`);
    await page.locator("[data-venue-eye]").focus();
    await page.keyboard.press("ArrowDown");
    await settle(page);
    check("the arrow keys move the viewer a row", (await distance(page)) > picked);

    // --- 5. room light on a projected picture, and on an LED wall
    await page.locator('[data-venue-view="middle"]').click();
    await settle(page);
    const before = await pictureLuma(page);
    const house = page.getByRole("slider", { name: "場燈" });
    await house.focus();
    await house.press("End");
    await page.waitForTimeout(1500);
    const washed = await pictureLuma(page);
    await shot(page, "venue-06-house-lights");
    // (the darkest ink of a sheet is not always black, and the lighter it is the less the same light lifts it)
    check("house lights wash the projected picture out: its darkest part turns grey", washed.darkest > before.darkest + 15 && washed.mean > before.mean + 25, `darkest ${before.darkest.toFixed(0)} → ${washed.darkest.toFixed(0)}, mean ${before.mean.toFixed(0)} → ${washed.mean.toFixed(0)}`);
    const pictureLine = await page.locator("[data-venue-picture]").innerText();
    check("the panel says what the house projector gives the picture", /5\.5 × 3\.1 m/.test(pictureLine) && /1024 × 576/.test(pictureLine), pictureLine);
    await page.getByRole("radio", { name: "LED 牆" }).click();
    await page.waitForTimeout(2500);
    await settle(page);
    const led = await pictureLuma(page);
    const ledHolder = await page.locator("[data-venue-stage]").evaluate((e) => e.clientWidth);
    check("an LED wall keeps its blacks under the same light, and is not held to the projector's pixels", led.darkest - before.darkest < (washed.darkest - before.darkest) / 2 && ledHolder === 1280, `darkest ${before.darkest.toFixed(0)} → ${led.darkest.toFixed(0)}, ${ledHolder} px`);
    await house.focus();
    await house.press("Home");
    await shot(page, "venue-07-led");
    await page.getByRole("radio", { name: "投影幕" }).click();

    // --- 6. the numbers and where they come from
    const facts = await page.locator("dl").innerText();
    const sources = await page.locator("dl a").evaluateAll((as) => as.map((a) => a.href));
    const estimates = (facts.match(/估計/g) ?? []).length;
    check("the panel lists the hall's numbers: 288 seats in the model, sourced figures linked to the venue office, estimates marked", /288 席/.test(facts) && /模型裡的座位數\s*288/.test(facts) && sources.length >= 6 && sources.every((u) => u.startsWith("https://www.active.ntu.edu.tw/")) && estimates >= 5, `${sources.length} sourced, ${estimates} estimated`);

    // --- 7. the song plays
    const timeText = () => page.locator("[data-venue-viewport]").getByText(/^\d+:\d\d \/ \d+:\d\d$/).innerText();
    const t0 = await timeText();
    await page.locator("[data-venue-play]").click();
    // (the clock shows whole seconds, and a busy machine starts the song late: wait for it, not for a time)
    let t1 = t0;
    for (const end = Date.now() + 20_000; t1 === t0 && Date.now() < end; t1 = await timeText()) await page.waitForTimeout(250);
    const playing = await page.locator("[data-venue-stage] [data-stage-backend]").count();
    check("the play button runs the song on the screen", t0 !== t1 && (await page.locator("[data-venue-play]").getAttribute("aria-label")) === "暫停" && playing === 1, `${t0} → ${t1}`);
    await page.locator("[data-venue-play]").click();

    // --- 8. a 390 px screen
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const small = await phone.newPage();
    watch(small, "phone");
    await small.goto(`${BASE}/p/${id}/venue`, { waitUntil: "load" });
    await small.waitForFunction(() => Number(document.querySelector("[data-venue-canvas]")?.dataset.frames ?? 0) > 3, null, { timeout: WAIT });
    await small.waitForTimeout(3000);
    const fit = await small.evaluate(() => {
      const c = document.querySelector("[data-venue-canvas]").getBoundingClientRect();
      const v = document.querySelector("[data-venue-view]").getBoundingClientRect();
      return { scroll: document.scrollingElement.scrollWidth, canvas: Math.round(c.height), view: Math.round(v.height) };
    });
    check("the page fits a 390 px screen: the hall on top, the controls below", fit.scroll <= 390 && fit.canvas >= 300 && fit.view >= 36, JSON.stringify(fit));
    await shot(small, "venue-08-phone");
    await phone.close();

    check("no browser error", problems.length === 0, problems.slice(0, 3).join(" | "));
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
