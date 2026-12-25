// End-to-end check of 字卡質感 (round 39) in a real browser, against a running server and this repo's
// image stub (scripts/image-stub.cjs, started in-process here with its busy still: a hostile
// material, noise and stripes from near-black to white). Never calls a real image API.
//
//   NEXT_DIST_DIR=.next-mat npm run build
//   LRCLIB_STUB_PORT=3495 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-mat LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3495/lrclib/api \
//   GEMINI_API_KEY=test AI_BACKGROUND_TEST_BASE_URL=http://127.0.0.1:3497 \
//   NEXT_DIST_DIR=.next-mat npx next start -p 3396
//   BASE=http://localhost:3396 STUB_PORT=3497 SHOTS=/tmp/shots node scripts/e2e-title-material.cjs
//
// Checks: the design overview's 歌名字卡 switch and the 上質感 press (confirmed with what is sent and
// what it costs); the one request carries one PNG of the card's glyphs in the output's shape and a
// prompt without the title, the artist or a lyric, to the model that keeps a picture's content; the
// answer is stored as the song's one title material (not a still, counted as one image call); on
// stage the letters carry it only while the card shows, and only inside the glyphs; switching it off
// or changing the card's layout brings the plain card back; a second press replaces it; stale, wrong
// size and non-PNG requests buy nothing; the export draws it; 390 px fits.
// (SKIP_EXPORT=1 leaves out the export frames, the slow part under software GL.)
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

const BASE = process.env.BASE || "http://localhost:3396";
const STUB_PORT = Number(process.env.STUB_PORT || 3497);
const { createImageStub } = require("./image-stub.cjs");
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
async function stageAt(page, id, t, extra = "") {
  await page.goto(`${BASE}/stage-lab?chrome=0&play=0&aq=0&project=${id}&program=plan&t=${t}${extra}`, { waitUntil: "load", timeout: WAIT });
  await page.waitForFunction(
    () => {
      const e = document.querySelector("[data-stage-backend]");
      return e && e.getAttribute("data-stage-backend") && e.getAttribute("data-scene-program") !== "pending";
    },
    null,
    { timeout: WAIT },
  );
  await page.waitForTimeout(5000);
  // (on a busy machine the picture of the material can still be on its way: it is what the stage shows then that is looked at)
  await page.waitForFunction(() => document.querySelector("[data-stage-backend]")?.getAttribute("data-stage-title-material") !== "loading", null, { timeout: WAIT });
  await page.waitForTimeout(300);
  const info = await page.evaluate(() => {
    const el = document.querySelector("[data-type-layer]");
    return {
      text: (el?.textContent ?? "").trim(),
      recipe: el?.getAttribute("data-recipe") ?? null,
      line: el?.getAttribute("data-line") ?? null,
      material: document.querySelector("[data-stage-backend]")?.getAttribute("data-stage-title-material") ?? null,
    };
  });
  return { ...info, png: await page.screenshot() };
}

async function difference(page, a, b) {
  return page.evaluate(
    async ([x, y]) => {
      const load = async (b64) => createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
      const [ia, ib] = await Promise.all([load(x), load(y)]);
      const read = (bitmap) => {
        const c = new OffscreenCanvas(bitmap.width, bitmap.height);
        const g = c.getContext("2d", { willReadFrequently: true });
        g.drawImage(bitmap, 0, 0);
        return g.getImageData(0, 0, bitmap.width, bitmap.height).data;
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
    [a.toString("base64"), b.toString("base64")],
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


const stubLog = async () => (await fetch(`http://127.0.0.1:${STUB_PORT}/__stub/log`)).json();
const materials = (project) => (project.assets ?? []).filter((a) => a.origin === "ai-background" && typeof a.titleCard === "string");
async function post(url, body) {
  const res = await fetch(BASE + url, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* not JSON */
  }
  return { status: res.status, json };
}

(async () => {
  const stub = createImageStub({ still: "busy" });
  await stub.listen(STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const id = await makeSong();
    const lyricWords = (await api("GET", `/api/projects/${id}`)).lyrics.lines.map((l) => l.text).filter((t) => t && t.trim().length >= 4);
    const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const lab = await context.newPage();
    watch(lab, "lab");
    const pageContext = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    pageContext.setDefaultNavigationTimeout(90000);
    const page = await pageContext.newPage();
    watch(page, "overview");

    // --- 1. the design overview: the card's switch, then the material's button
    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    const panel = page.locator("[data-title-material]");
    await panel.waitFor({ timeout: WAIT });
    await panel.scrollIntoViewIfNeeded();
    const sw = page.locator("[data-title-card-switch]");
    check("設計總覽 shows 歌名字卡, off, with no material offered yet", (await sw.getAttribute("aria-checked")) === "false" && (await page.locator("[data-title-material-start]").count()) === 0 && (await panel.getAttribute("data-title-material")) === "none");
    const before = await api("GET", `/api/projects/${id}/ai-backgrounds`);
    check("with the card off the server refuses a material and says why", before.material?.supported === true && /歌名字卡/.test(before.material?.blocked ?? ""), JSON.stringify(before.material));
    await sw.click();
    const start = page.locator("[data-title-material-start]");
    await start.waitFor({ timeout: WAIT });
    await page.waitForFunction(() => document.querySelector("[data-title-material-start]") && !document.querySelector("[data-title-material-start]").disabled, null, { timeout: WAIT });
    check("turning the card on stores it and offers 上質感", (await api("GET", `/api/projects/${id}`)).output?.titleCard === true && ((await start.textContent()) ?? "").includes("上質感"));
    const plainCard = await stageAt(lab, id, 4, STILL);
    const noise = (await difference(lab, plainCard.png, (await stageAt(lab, id, 4, STILL)).png)).mean;
    check("on stage the plain card shows, with no material", plainCard.text === TITLE && plainCard.material === null, `material=${plainCard.material}`);

    // --- 2. the press is confirmed with what is sent and what it costs; cancelling buys nothing
    await page.locator("select[data-title-material-choice]").selectOption("chrome");
    await start.click();
    const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await dialog.first().waitFor({ timeout: WAIT });
    const consent = (await dialog.first().textContent()) ?? "";
    check("the confirmation names the service, what the picture shows, that no lyric is sent, the price and the count", /Google Gemini/.test(consent) && /歌名與團名/.test(consent) && /歌詞不會送出/.test(consent) && /付費一次/.test(consent) && /0／9/.test(consent) && /鏡面鉻/.test(consent), consent.slice(0, 160));
    await dialog.first().getByRole("button", { name: "取消" }).click();
    await page.waitForTimeout(600);
    check("cancelling sends nothing", (await stubLog()).length === 0);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      await panel.screenshot({ path: path.join(SHOTS, "material-01-panel.png") });
    }

    // --- 3. one press: one request, one PNG of the glyphs, no song text in the prompt
    await start.click();
    await dialog.first().getByRole("button", { name: "送出並生成" }).click();
    await page.waitForFunction(() => document.querySelector("[data-title-material]")?.getAttribute("data-title-material") === "on", null, { timeout: WAIT });
    const log = await stubLog();
    const sent = log[0] ?? {};
    check("one press is one request, to the model that keeps a picture's content", log.length === 1 && sent.model === "gemini-nano-banana-3" && sent.aspectRatio === "16:9", `${log.length} request(s), model=${sent.model}, ${sent.aspectRatio}`);
    check("it carries exactly one PNG: the card's glyphs", sent.references?.length === 1 && sent.references[0].type === "image/png" && sent.references[0].bytes > 2000, JSON.stringify(sent.references));
    const prompt = String(sent.prompt ?? "");
    check("the prompt names the material and holds no title, artist or lyric", /chrome/i.test(prompt) && /pure black/i.test(prompt) && !prompt.includes(TITLE) && !prompt.includes(ARTIST) && !lyricWords.some((w) => prompt.includes(w)), prompt.slice(0, 140));
    check("the key travels in a header, never in the address", sent.key === true && sent.keyInUrl === false);
    let project = await api("GET", `/api/projects/${id}`);
    let mats = materials(project);
    const first = mats[0];
    check("the answer is stored as the song's title material, named for its layout", mats.length === 1 && /^[a-z0-9]{4,24}$/.test(first.titleCard) && first.kind === "image" && (first.tags ?? []).includes("字卡質感") && first.name.includes("鏡面鉻"), JSON.stringify(first && { name: first.name, titleCard: first.titleCard, tags: first.tags }));
    const status = await api("GET", `/api/projects/${id}/ai-backgrounds`);
    check("it counts as one image call and takes no still's place", status.calls === 1 && status.kept === 0 && status.running === false, `calls=${status.calls} kept=${status.kept}`);
    await page.locator("[data-title-material-preview]").waitFor({ timeout: WAIT });
    if (SHOTS) await panel.screenshot({ path: path.join(SHOTS, "material-02-made.png") });

    // --- 4. on stage: the letters carry it, only while the card shows, only inside the glyphs
    const withMat = await stageAt(lab, id, 4, STILL);
    check("the stage draws the card with the material", withMat.text === TITLE && withMat.material === "on", `material=${withMat.material}`);
    const d = await difference(lab, plainCard.png, withMat.png);
    check("the frame changes with it, beyond the frame-to-frame noise", d.mean > Math.max(0.25, 1.6 * noise), `${fmt(d)}, noise ${noise.toFixed(3)}`);
    if (SHOTS) {
      fs.writeFileSync(path.join(SHOTS, "material-03-stage-plain.png"), plainCard.png);
      fs.writeFileSync(path.join(SHOTS, "material-04-stage-material.png"), withMat.png);
    }
    const sungPlain = await stageAt(lab, id, 12, `&background=0${STILL}`);
    await api("PATCH", `/api/projects/${id}/assets/${first.id}`, { stageOff: true });
    const offCard = await stageAt(lab, id, 4, STILL);
    const sungOff = await stageAt(lab, id, 12, `&background=0${STILL}`);
    const sungNoise = (await difference(lab, sungOff.png, (await stageAt(lab, id, 12, `&background=0${STILL}`)).png)).mean;
    const sungDiff = await difference(lab, sungPlain.png, sungOff.png);
    check("a sung line is not touched by it (the material is the card's only)", sungPlain.material === null && sungDiff.mean <= Math.max(0.3, 2.5 * sungNoise), `${fmt(sungDiff)}, noise ${sungNoise.toFixed(3)}`);
    const back = await difference(lab, plainCard.png, offCard.png);
    check("switched off, the plain card is back", offCard.material === null && back.mean <= Math.max(0.3, 2.5 * noise), `material=${offCard.material}, ${fmt(back)}, noise ${noise.toFixed(3)}`);
    await api("PATCH", `/api/projects/${id}/assets/${first.id}`, { stageOff: false });

    // --- 5. requests that must buy nothing
    const glyphs = await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = 1376;
      c.height = 768;
      const g = c.getContext("2d");
      g.fillStyle = "#000";
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = "#fff";
      g.font = "700 160px sans-serif";
      g.fillText("TEST", 200, 420);
      const small = document.createElement("canvas");
      small.width = 640;
      small.height = 360;
      small.getContext("2d").fillRect(0, 0, 640, 360);
      return { ok: c.toDataURL("image/png").split(",")[1], small: small.toDataURL("image/png").split(",")[1], jpeg: c.toDataURL("image/jpeg").split(",")[1] };
    });
    const callsNow = (await api("GET", `/api/projects/${id}/ai-backgrounds`)).calls;
    const stale = await post(`/api/projects/${id}/title-card`, { glyphs: glyphs.ok, layout: first.titleCard, material: "foil", expectCalls: callsNow - 1 });
    const wrongSize = await post(`/api/projects/${id}/title-card`, { glyphs: glyphs.small, layout: first.titleCard, material: "foil", expectCalls: callsNow });
    const notPng = await post(`/api/projects/${id}/title-card`, { glyphs: glyphs.jpeg, layout: first.titleCard, material: "foil", expectCalls: callsNow });
    const noMaterial = await post(`/api/projects/${id}/title-card`, { glyphs: glyphs.ok, layout: first.titleCard, material: "velvet", expectCalls: callsNow });
    const badLayout = await post(`/api/projects/${id}/title-card`, { glyphs: glyphs.ok, layout: "../x", material: "foil", expectCalls: callsNow });
    const crossSite = await fetch(`${BASE}/api/projects/${id}/title-card`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ glyphs: glyphs.ok, layout: first.titleCard, material: "foil", expectCalls: callsNow }) });
    const afterBad = await api("GET", `/api/projects/${id}/ai-backgrounds`);
    check(
      "a stale count (409), a wrong-size picture (409), a JPEG (400), an unknown material (400), a bad layout key (400) and another site (403) buy nothing",
      stale.status === 409 && wrongSize.status === 409 && notPng.status === 400 && noMaterial.status === 400 && badLayout.status === 400 && crossSite.status === 403 && afterBad.calls === callsNow && (await stubLog()).length === 1,
      `${stale.status} ${wrongSize.status} ${notPng.status} ${noMaterial.status} ${badLayout.status} ${crossSite.status}, calls ${afterBad.calls}, requests ${(await stubLog()).length}`,
    );
    stub.queue("prompt-blocked");
    const blocked = await post(`/api/projects/${id}/title-card`, { glyphs: glyphs.ok, layout: first.titleCard, material: "foil", expectCalls: callsNow });
    const afterBlocked = await api("GET", `/api/projects/${id}/ai-backgrounds`);
    check("a request the service refused before generating is not counted, and the material stays", blocked.status >= 400 && afterBlocked.calls === callsNow && materials(await api("GET", `/api/projects/${id}`))[0]?.id === first.id, `status ${blocked.status}, calls ${afterBlocked.calls}: ${blocked.json?.error ?? ""}`);

    // --- 6. a second press replaces the material (one per song)
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("[data-title-material-start]").waitFor({ timeout: WAIT });
    await page.waitForFunction(() => !document.querySelector("[data-title-material-start]")?.disabled, null, { timeout: WAIT });
    check("a reload keeps the material and offers 重新上質感", (await page.locator("[data-title-material]").getAttribute("data-title-material")) === "on" && ((await page.locator("[data-title-material-start]").textContent()) ?? "").includes("重新上質感"));
    await page.locator("[data-title-material-start]").click();
    const again = (await dialog.first().textContent()) ?? "";
    await dialog.first().getByRole("button", { name: "送出並生成" }).click();
    await page.waitForFunction(() => !document.querySelector("[data-title-material-status]")?.textContent?.includes("正在") && document.querySelector("[data-title-material]")?.getAttribute("data-title-material") === "on" && !document.querySelector("[data-title-material-start]")?.disabled, null, { timeout: WAIT });
    project = await api("GET", `/api/projects/${id}`);
    mats = materials(project);
    const second = mats[0];
    const status2 = await api("GET", `/api/projects/${id}/ai-backgrounds`);
    check("the new material takes the old one's place and the count goes up by one", mats.length === 1 && second.id !== first.id && status2.calls === callsNow + 1 && /取代/.test(again), `${mats.length} material(s), calls ${status2.calls}`);
    const gone = await fetch(`${BASE}/api/projects/${id}/assets/${first.id}`);
    check("the replaced picture is no longer served", gone.status === 404, `status ${gone.status}`);

    // --- 7. the export's offline renderer draws it
    if (process.env.SKIP_EXPORT !== "1") {
      const exp = await exportPage(pageContext, id);
      const withM = await exportFrame(exp, "0:04.00");
      const sameM = await exportFrame(exp, "0:04.00");
      await api("PATCH", `/api/projects/${id}/assets/${second.id}`, { stageOff: true });
      const exp2 = await exportPage(pageContext, id);
      const withoutM = await exportFrame(exp2, "0:04.00");
      await api("PATCH", `/api/projects/${id}/assets/${second.id}`, { stageOff: false });
      const same = await difference(exp2, withM, sameM);
      const moved = await difference(exp2, withoutM, withM);
      check("the export renders the same frame twice", same.changed === 0, fmt(same));
      check("the export's card carries the material", moved.changed > 0.002, fmt(moved));
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "material-05-export.png"), withM);
      await exp2.close();
    }

    // --- 8. a changed layout: the stage shows the plain card, the panel says so
    const meta = (await api("GET", `/api/projects/${id}`)).meta;
    await api("PATCH", `/api/projects/${id}`, { meta: { ...meta, title: "夏夜的末班車" } });
    const renamed = await stageAt(lab, id, 4);
    check("after the title changed the stage shows the plain card (the material was made for another layout)", renamed.text === "夏夜的末班車" && renamed.material === "stale", `text=「${renamed.text}」 material=${renamed.material}`);
    const pp = await pageContext.newPage();
    watch(pp, "phone");
    await pp.setViewportSize({ width: 390, height: 844 });
    await pp.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await pp.locator("[data-title-material]").waitFor({ timeout: WAIT });
    await pp.waitForFunction(() => document.querySelector("[data-title-material]")?.getAttribute("data-title-material") === "stale", null, { timeout: WAIT });
    await pp.locator("[data-title-material]").scrollIntoViewIfNeeded();
    check("the panel says the layout changed and what to do", ((await pp.locator("[data-title-material-stale]").textContent()) ?? "").includes("重新上一次"));
    const overflow = await pp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check("at 390 px the page does not scroll sideways", overflow <= 1, `overflow ${overflow}px`);
    if (SHOTS) await pp.locator("[data-title-material]").screenshot({ path: path.join(SHOTS, "material-06-phone-stale.png") });
    await api("PATCH", `/api/projects/${id}`, { meta });
    const restored = await stageAt(lab, id, 4);
    check("with the title put back the material applies again", restored.material === "on", `material=${restored.material}`);

    // --- 9. delete: the plain card, the picture gone, the count kept
    await pp.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await pp.locator("[data-title-material-delete]").waitFor({ timeout: WAIT });
    await pp.locator("[data-title-material-delete]").scrollIntoViewIfNeeded();
    await pp.locator("[data-title-material-delete]").click();
    const del = pp.getByRole("alertdialog").or(pp.getByRole("dialog"));
    const delText = (await del.first().textContent()) ?? "";
    await del.first().getByRole("button", { name: "刪除" }).click();
    await pp.waitForFunction(() => document.querySelector("[data-title-material]")?.getAttribute("data-title-material") === "none", null, { timeout: WAIT });
    const end = await api("GET", `/api/projects/${id}/ai-backgrounds`);
    check("deleting says the count is not given back, removes the material and keeps the count", /不會退回/.test(delText) && /歌名字卡/.test(delText) && materials(await api("GET", `/api/projects/${id}`)).length === 0 && end.calls === status2.calls, `calls ${end.calls}`);
    const bareAgain = await stageAt(lab, id, 4);
    check("and the stage shows the plain card", bareAgain.text === TITLE && bareAgain.material === null, `material=${bareAgain.material}`);

    check("no browser error", problems.length === 0, problems.slice(0, 3).join(" | "));
  } catch (e) {
    check("the run completed", false, e && e.stack ? e.stack.split("\n").slice(0, 3).join(" ") : String(e));
  } finally {
    await browser.close();
    await stub.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
