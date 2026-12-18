// End-to-end check of AI 背景圖's motion clips (round 33) in a real browser, against a production
// server and this repo's image stub (scripts/image-stub.cjs, started in-process here: it also plays
// Gemini's Interactions API for the video model). Never calls a real image or video API.
//
//   NEXT_DIST_DIR=.next-motion npm run build
//   LRCLIB_STUB_PORT=3485 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-motion LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3485/lrclib/api \
//   GEMINI_API_KEY=test AI_BACKGROUND_TEST_BASE_URL=http://127.0.0.1:3486 \
//   NEXT_DIST_DIR=.next-motion npx next start -p 3384
//   BASE=http://localhost:3384 STUB_PORT=3486 SHOTS=/tmp/shots node scripts/e2e-ai-motion.cjs
//
// Checks: a generated still offers 「讓它動起來」; the press is confirmed with what it costs and what is
// sent, and cancelling buys nothing; confirming posts the still's own bytes and the motion prompt to
// the video model in the background; the card shows the wait, also after a reload; the page fetches
// the clip by itself and the card then previews it, with a 「動態」 switch; the live stage plays the
// clip behind the song (and holds it under 凍結), the export renders the clip's exact frame and the
// still at the loop point; switching 動態 off puts the still back everywhere; a refused generation is
// told on the card and not counted; deleting the still deletes its clip; the panel fits a 390 px screen.
// Round 37: the request carries the still as the first and the last frame and the clip is stored and
// labelled as a seamless loop; a model that refuses the two frames is asked once with the first frame
// alone (uncounted), and that clip is stored and labelled as open-ended.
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
const { createImageStub } = require("./image-stub.cjs");

const BASE = process.env.BASE || "http://localhost:3384";
const STUB_PORT = Number(process.env.STUB_PORT || 3486);
const SHOTS = process.env.SHOTS || "";
const SKIP_EXPORT = process.env.SKIP_EXPORT === "1";
const REPO = path.resolve(__dirname, "..");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
const WAIT = 180_000;
const TITLE = "動態背景之歌";
const ARTIST = "測試樂團";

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
  form.set("meta", JSON.stringify({ title, artist: ARTIST, duration: 73 }));
  form.set("analysis", "null");
  const created = await fetch(`${BASE}/api/projects`, { method: "POST", body: form });
  if (!created.ok) throw new Error(`create: ${created.status} ${await created.text()}`);
  const project = await created.json();
  const run = await fetch(`${BASE}/api/projects/${project.id}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lyricsText: lrc }) });
  const text = await run.text();
  if (!/"type":"done"/.test(text)) throw new Error(`process did not finish: ${text.slice(-300)}`);
  return { id: project.id, lrc };
}

const getProject = async (id) => (await fetch(`${BASE}/api/projects/${id}`)).json();
const motionStatus = async (id) => (await fetch(`${BASE}/api/projects/${id}/ai-motion`)).json();
const clipsOf = (project) => project.assets.filter((a) => a.origin === "ai-background" && a.motionOf);
const stillsOf = (project) => project.assets.filter((a) => a.origin === "ai-background" && !a.motionOf);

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
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: "jpeg", quality: 85 });
}

const panel = (page) => page.locator('[data-testid="ai-backgrounds"]');
const card = (page, n = 0) => panel(page).locator("[data-ai-still]").nth(n);

async function generate(page) {
  await page.locator("[data-ai-generate]").click();
  await page.waitForFunction(
    () => {
      const status = document.querySelector("[data-ai-status]")?.textContent ?? "";
      const error = document.querySelector("[data-ai-error]")?.textContent ?? "";
      return /已生成 \d+ 張/.test(status) || error.trim().length > 0;
    },
    null,
    { timeout: WAIT },
  );
}

/** How much two screenshots differ: the share of pixels that changed, and the mean change per pixel. */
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

/** The live stage at a held song time: waits for the still, answers what the still on screen drew and two frames 1.5 s apart. */
async function stageFrames(context, id, extra = "") {
  const page = await context.newPage();
  watch(page, `stage${extra}`);
  await page.setViewportSize({ width: 960, height: 540 });
  await page.goto(`${BASE}/stage-lab?project=${id}&program=plan&chrome=0&play=0&aq=0&t=20${extra}`, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("[data-stage-background]")?.getAttribute("data-stage-background") === "on", null, { timeout: 60_000 });
  // the clip needs a moment to load; a stage without one never says "clip"
  const seen = await page
    .waitForFunction(() => document.querySelector("[data-stage-motion]")?.getAttribute("data-stage-motion") === "clip", null, { timeout: 12_000 })
    .then(() => true)
    .catch(() => false);
  await page.waitForTimeout(1200);
  const a = await page.screenshot();
  await page.waitForTimeout(1500);
  const b = await page.screenshot();
  const flag = await page.evaluate(() => document.querySelector("[data-stage-motion]")?.getAttribute("data-stage-motion") ?? null);
  const diff = await difference(page, a, b);
  await page.close();
  return { seen, flag, diff, a, b };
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

(async () => {
  // the first read of a generation answers "in_progress", the second has the clip
  const stub = createImageStub({ videoPolls: 1 });
  await stub.listen(STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const { id, lrc } = await makeSong(TITLE);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    let page = await context.newPage();
    watch(page, "panel");
    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-ai-generate]", { timeout: WAIT });
    await panel(page).scrollIntoViewIfNeeded();
    await generate(page);
    await page.waitForSelector('[data-ai-still][data-ai-motion="offer"]', { timeout: WAIT });
    const stillId = await card(page).getAttribute("data-ai-still");
    const stillBytes = Buffer.from(await (await fetch(`${BASE}/api/projects/${id}/assets/${stillId}`)).arrayBuffer()).length;

    // --- 1. the offer
    const counts = (await page.locator("[data-ai-motion-counts]").textContent()) ?? "";
    check("a generated still offers 「讓它動起來」, with the song's motion count", (await card(page).locator("[data-ai-motion-start]").isEnabled()) && counts.includes("動態背景：這首歌已用 0／4 次"), counts);
    await shot(page, "motion-01-offer");

    // --- 2. the press is confirmed with its price; cancelling buys nothing
    let mark = stub.log().length;
    await card(page).locator("[data-ai-motion-start]").click();
    await page.locator("dialog[open]").waitFor({ timeout: 5000 });
    const consent = (await page.locator("dialog[open]").innerText()).replace(/\s+/g, " ");
    check(
      "the confirm says what is bought, what it costs next to a still, what counts and what is sent",
      ["Google Gemini", "8 秒", "720p", "十幾張背景圖", "帳單為準", "逾時或影片不能用也算一次", "0／4", "不含歌詞、歌名與團名"].every((part) => consent.includes(part)),
      consent.slice(0, 140),
    );
    await page.waitForTimeout(350);
    await shot(page, "motion-02-confirm");
    await page.locator("dialog[open]").getByRole("button", { name: "取消" }).click();
    await page.waitForTimeout(400);
    check("cancel sends nothing and counts nothing", stub.log().length === mark && (await motionStatus(id)).calls === 0);

    // --- 3. confirm: the still and the motion prompt go to the video model, in the background
    await card(page).locator("[data-ai-motion-start]").click();
    await page.locator("dialog[open]").getByRole("button", { name: "開始製作" }).click();
    await page.waitForSelector('[data-ai-still][data-ai-motion="pending"]', { timeout: 30_000 });
    const sent = stub.log().slice(mark).find((l) => l.kind === "video") ?? {};
    check(
      "the stub received one image-to-video request in the background: 16:9, 720p, 8 s",
      stub.log().slice(mark).filter((l) => l.kind === "video").length === 1 && sent.model === "gemini-omni-1.2-flash" && sent.task === "image_to_video" && sent.aspectRatio === "16:9" && sent.resolution === "720p" && sent.duration === "8s" && sent.background === true,
      JSON.stringify({ model: sent.model, task: sent.task, aspect: sent.aspectRatio, resolution: sent.resolution, duration: sent.duration, background: sent.background }),
    );
    check("it carried the still's own bytes, with the key in a header", sent.image?.type === "image/png" && sent.image?.bytes === stillBytes && sent.key === true && sent.keyInUrl === false, `${sent.image?.bytes} of ${stillBytes} bytes`);
    check(
      "round 37: the still is both the first and the last frame, and the prompt asks for a perfect loop",
      sent.images === 2 && sent.sameImages === true && /It is a perfect loop/.test(sent.prompt ?? "") && (sent.prompt ?? "").endsWith("Use this image as both the starting frame and the final frame."),
      `images=${sent.images} same=${sent.sameImages}`,
    );
    const lyricWords = lrc.split("\n").map((l) => l.replace(/^\[[^\]]*\]/, "").trim()).filter((l) => l.length >= 2);
    check(
      "the prompt says how to move and nothing about the song",
      /locked off/.test(sent.prompt ?? "") && /no flashes/.test(sent.prompt ?? "") && !sent.prompt.includes(TITLE) && !sent.prompt.includes(ARTIST) && !lyricWords.some((w) => sent.prompt.includes(w)),
      `${(sent.prompt ?? "").length} characters`,
    );
    const waitText = ((await card(page).locator("[data-ai-motion-wait]").textContent()) ?? "").replace(/\s+/g, "");
    const notice = (await page.locator("[data-ai-motion-status]").textContent()) ?? "";
    const pending = await motionStatus(id);
    check("the card shows the wait and the page says it can be left", /製作動態中・已等\d+秒/.test(waitText) && notice.includes("可以離開這個頁面") && pending.calls === 1 && pending.pending?.still === stillId, `${waitText} | ${notice}`);
    check("no second clip can be started meanwhile", (pending.blocked ?? "").includes("正在製作"));
    await shot(page, "motion-03-pending");

    // --- 4. the wait survives a reload, and the page fetches the clip by itself
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("[data-ai-still]", { timeout: WAIT });
    const afterReload = await card(page).getAttribute("data-ai-motion");
    check("after a reload the card still shows the wait (or the finished clip)", afterReload === "pending" || afterReload === "on", String(afterReload));
    await page.waitForSelector('[data-ai-still][data-ai-motion="on"]', { timeout: 90_000 });
    await panel(page).scrollIntoViewIfNeeded();
    const project = await getProject(id);
    const clip = clipsOf(project)[0] ?? {};
    check(
      "the clip is stored as the motion of its still (one paid call, one check that found it)",
      clipsOf(project).length === 1 && clip.motionOf === stillId && clip.kind === "video" && clip.mimeType === "video/webm" && (clip.tags ?? []).join("+") === "AI 生成+動態背景" && (await motionStatus(id)).calls === 1 && stillsOf(project).length === 1,
      JSON.stringify({ kind: clip.kind, mime: clip.mimeType, tags: clip.tags, duration: clip.duration }),
    );
    const checks = stub.log().filter((l) => l.kind === "video-check").map((l) => l.status);
    check("the server asked twice: still running, then done", checks.join(",") === "in_progress,done", checks.join(","));
    const preview = card(page).locator("[data-ai-motion-preview]");
    await page.waitForFunction(() => (document.querySelector("[data-ai-motion-preview]")?.readyState ?? 0) >= 2, null, { timeout: 30_000 }).catch(() => {});
    const t0 = await preview.evaluate((v) => ({ t: v.currentTime, w: v.videoWidth, paused: v.paused, muted: v.muted, loop: v.loop }));
    await page.waitForTimeout(1200);
    const t1 = await preview.evaluate((v) => v.currentTime);
    check("the card previews the clip: playing, muted, looping", t0.w === 640 && !t0.paused && t0.muted && t0.loop && t1 !== t0.t, JSON.stringify({ ...t0, later: t1 }));
    check("the card has a 「動態」 switch, on", (await card(page).getByRole("switch", { name: /使用動態背景/ }).getAttribute("aria-checked")) === "true");
    const loopLabel = card(page).locator("[data-ai-motion-loop]");
    check(
      "round 37: the clip is stored as a seamless loop and the card says so",
      clipsOf(await getProject(id))[0]?.motionLoop === true && (await loopLabel.getAttribute("data-ai-motion-loop")) === "yes" && ((await loopLabel.textContent()) ?? "").includes("無縫循環"),
      (await loopLabel.textContent()) ?? "",
    );
    await shot(page, "motion-04-clip");
    const libraryLabels = await page.locator('[data-testid="asset-library"] [data-ai-asset]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    check("素材 lists the clip as 動態背景", libraryLabels.some((l) => /動態背景/.test(l ?? "")) && libraryLabels.length === 2, libraryLabels.join(" | "));

    // --- 5. the live stage: the clip plays behind the song, and 凍結 holds it
    for (const p of context.pages()) if (p !== page) await p.close();
    const live = await stageFrames(context, id);
    check("the live stage shows the still's motion clip", live.seen && live.flag !== null, `flag=${live.flag}`);
    const frozen = await stageFrames(context, id, "&freeze=1");
    check("under 凍結 the background holds with the scene: two frames 1.5 s apart are identical", !frozen.seen && frozen.diff.changed === 0, `flag=${frozen.flag} ${fmt(frozen.diff)}`);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, "motion-05-stage-a.png"), live.a);
      fs.writeFileSync(path.join(SHOTS, "motion-05-stage-b.png"), live.b);
    }

    // --- 6. the export renders the clip's exact frame, and the still at the loop point
    let exportOn = null;
    if (!SKIP_EXPORT) {
      const exp = await exportPage(context, id);
      const mid = await exportFrame(exp, "0:21.00");
      const again = await exportFrame(exp, "0:21.00");
      const loop = await exportFrame(exp, "0:20.00");
      exportOn = { mid, loop };
      const same = await difference(exp, mid, again);
      check("the export renders the same frame twice", same.changed === 0, fmt(same));
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "motion-06-export-clip.png"), mid);
      await exp.close();
    }

    // --- 7. 動態 off: the still is back, on the stage and in the export
    page = await context.newPage();
    watch(page, "panel-2");
    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-ai-still][data-ai-motion="on"]', { timeout: WAIT });
    await panel(page).scrollIntoViewIfNeeded();
    await card(page).getByRole("switch", { name: /使用動態背景/ }).click();
    await page.waitForSelector('[data-ai-still][data-ai-motion="off"]', { timeout: 30_000 });
    const offClip = clipsOf(await getProject(id))[0] ?? {};
    check("switching 動態 off keeps the clip and stops using it", offClip.stageOff === true && (await card(page).locator("[data-ai-motion-preview]").isHidden()) && (await card(page).getAttribute("data-stage")) === "on");
    await shot(page, "motion-07-off");
    const still = await stageFrames(context, id);
    check("the live stage is back on the still", !still.seen && still.flag === null, `flag=${still.flag}`);
    if (!SKIP_EXPORT && exportOn) {
      const exp = await exportPage(context, id);
      const midOff = await exportFrame(exp, "0:21.00");
      const loopOff = await exportFrame(exp, "0:20.00");
      const moved = await difference(exp, exportOn.mid, midOff);
      const seam = await difference(exp, exportOn.loop, loopOff);
      check("in the export the clip's frame differs from the still's away from the loop point", moved.changed > 0.002, fmt(moved));
      check("and at the loop point the export shows the still itself", seam.changed === 0, fmt(seam));
      if (SHOTS) fs.writeFileSync(path.join(SHOTS, "motion-06-export-still.png"), midOff);
      await exp.close();
    }

    // --- 8. a refused generation is told on the page and not counted
    page = await context.newPage();
    watch(page, "panel-3");
    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-ai-generate]", { timeout: WAIT });
    await panel(page).scrollIntoViewIfNeeded();
    await generate(page);
    await page.waitForFunction(() => document.querySelectorAll('[data-ai-still][data-ai-motion="offer"]').length === 1, null, { timeout: WAIT });
    stub.queue("video-safety");
    const second = panel(page).locator('[data-ai-still][data-ai-motion="offer"]');
    const secondId = await second.getAttribute("data-ai-still");
    await second.locator("[data-ai-motion-start]").click();
    await page.locator("dialog[open]").getByRole("button", { name: "開始製作" }).click();
    await page.waitForFunction(() => (document.querySelector("[data-ai-motion-error]")?.textContent ?? "").trim().length > 0, null, { timeout: 90_000 });
    const refusal = (await page.locator("[data-ai-motion-error]").textContent()) ?? "";
    const afterRefusal = await motionStatus(id);
    check("a generation the provider blocked is told in plain words and not counted", refusal.includes("內容安全審查") && refusal.includes("不計入") && afterRefusal.calls === 1 && !afterRefusal.pending, `${refusal} calls=${afterRefusal.calls}`);
    check("the still it was for offers the button again", (await panel(page).locator(`[data-ai-still="${secondId}"]`).getAttribute("data-ai-motion")) === "offer");
    await shot(page, "motion-08-refused");

    // --- 9. deleting the still deletes its clip
    const first = panel(page).locator(`[data-ai-still="${stillId}"]`);
    await first.getByRole("button", { name: /^刪除「AI 背景圖 1」$/ }).click();
    await page.locator("dialog[open]").waitFor({ timeout: 5000 });
    const warning = (await page.locator("dialog[open]").innerText()).replace(/\s+/g, " ");
    await page.locator("dialog[open]").getByRole("button", { name: "刪除" }).click();
    await page.waitForFunction((sid) => !document.querySelector(`[data-ai-still="${sid}"]`), stillId, { timeout: 30_000 });
    const afterDelete = await getProject(id);
    const gone = await fetch(`${BASE}/api/projects/${id}/assets/${clip.id}`);
    check("deleting a still says its clip goes too, and removes both", warning.includes("動態背景也會一起刪除") && clipsOf(afterDelete).length === 0 && stillsOf(afterDelete).length === 1 && gone.status === 404, `clip GET ${gone.status}`);
    check("the motion call is not given back", (await motionStatus(id)).calls === 1);

    // --- 10. a 390 px screen
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const small = await phone.newPage();
    watch(small, "phone");
    await small.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await small.waitForSelector("[data-ai-motion-start]", { timeout: WAIT });
    await small.locator("[data-ai-motion-start]").scrollIntoViewIfNeeded();
    const fit = await small.evaluate(() => {
      const b = document.querySelector("[data-ai-motion-start]").getBoundingClientRect();
      return { scroll: document.scrollingElement.scrollWidth, right: Math.round(b.right), h: Math.round(b.height) };
    });
    check("the panel fits a 390 px screen and the button is a full touch target", fit.scroll <= 390 && fit.right <= 390 && fit.h >= 44, JSON.stringify(fit));
    await shot(small, "motion-09-phone");
    await phone.close();

    // --- 11. round 37: a model that refuses the two frames gets the single first frame, once, and the clip says what it is
    const beforeOpen = stub.log().length;
    stub.queue("invalid-400");
    const last = panel(page).locator('[data-ai-still][data-ai-motion="offer"]').first();
    const lastId = await last.getAttribute("data-ai-still");
    await last.locator("[data-ai-motion-start]").click();
    const loopConsent = (await page.locator("dialog[open]").innerText()).replace(/\s+/g, " ");
    check("round 37: the confirmation says the still is both ends of the clip, and what happens otherwise", loopConsent.includes("第一格和最後一格") && loopConsent.includes("循環點會淡回原圖"), loopConsent.slice(0, 60));
    await page.locator("dialog[open]").getByRole("button", { name: "開始製作" }).click();
    await page.waitForSelector(`[data-ai-still="${lastId}"][data-ai-motion="pending"]`, { timeout: 30_000 });
    stub.finish();
    await page.waitForSelector(`[data-ai-still="${lastId}"][data-ai-motion="on"]`, { timeout: 120_000 });
    const openAsks = stub.log().slice(beforeOpen).filter((l) => l.kind === "video");
    const openClip = clipsOf(await getProject(id)).find((a) => a.motionOf === lastId);
    const openLabel = panel(page).locator(`[data-ai-still="${lastId}"] [data-ai-motion-loop]`);
    check("the refused request had two frames, the next one the first frame alone with the plain prompt", openAsks.length === 2 && openAsks[0].images === 2 && openAsks[1].images === 1 && !/Use this image as both/.test(openAsks[1].prompt ?? ""), openAsks.map((l) => l.images).join(","));
    check("the refusal was not counted: one more call, not two", (await motionStatus(id)).calls === 2, `calls=${(await motionStatus(id)).calls}`);
    check("that clip is an open-ended one and its card says the loop point fades to the still", !!openClip && openClip.motionLoop === undefined && (await openLabel.getAttribute("data-ai-motion-loop")) === "no" && ((await openLabel.textContent()) ?? "").includes("循環點淡回原圖"), (await openLabel.textContent()) ?? "");
    await shot(page, "motion-10-open-ended");

    check("no browser error", problems.length === 0, problems.slice(0, 3).join(" | "));
  } finally {
    await browser.close();
    await stub.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
