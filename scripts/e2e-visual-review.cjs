// End-to-end check of 看成品 (round 31) in a real browser, against a production server and this repo's
// Claude stub (scripts/claude-stub.cjs, started in-process here). Never calls the real API.
//
//   NEXT_DIST_DIR=.next-rev npm run build
//   LRCLIB_STUB_PORT=3465 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-review LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3465/lrclib/api \
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:3467 \
//   NEXT_DIST_DIR=.next-rev npx next start -p 3364
//   BASE=http://localhost:3364 STUB_PORT=3467 SHOTS=/tmp/shots node scripts/e2e-visual-review.cjs
//
// Checks: the composer's program is never sent to Claude; a program Claude wrote is looked at once on
// its own when the design overview opens (the stub receives one request with a labelled 1280 px JPEG
// per arc state, the program and the review rules), the page says what came of it and the project
// stores it; a reload does not pay again; 「請設計師再看一次成品」 asks again and a corrected program
// replaces the seen one (the key still is rendered again); a refused turn is recorded as failed and
// the program stays; the panel fits a 390 px screen; a cross-site POST is refused.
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

const BASE = process.env.BASE || "http://localhost:3364";
const STUB_PORT = Number(process.env.STUB_PORT || 3467);
const SHOTS = process.env.SHOTS || "";
const REPO = path.resolve(__dirname, "..");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
// software WebGL: a frame takes seconds, a review renders up to four of them
const RENDER_TIMEOUT = 420_000;

const results = [];
const problems = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function api(method, url, body, headers = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: body !== undefined ? { "content-type": "application/json", ...headers } : headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text };
}

/** A song designed without Claude (a free run): the composer's program. */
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
  const run = await fetch(`${BASE}/api/projects/${project.id}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lyricsText: lrc, free: true }) });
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
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: "jpeg", quality: 85 });
}

const reviewLine = (page) => page.locator('[data-testid="scene-review"]');

(async () => {
  const stub = createClaudeStub();
  await stub.listen(STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const status = await api("GET", "/api/status");
    check("the server has a Claude key (the stub's)", status.status === 200 && status.json?.claude === true, `claude=${status.json?.claude}`);

    // --- 1. the composer's program is never sent
    const offlineId = await makeSong("離線畫面之歌");
    let s = await api("GET", `/api/projects/${offlineId}/visual-review`);
    check("the composer's program is not eligible, and says why", s.status === 200 && s.json.enabled === true && s.json.eligible === false && s.json.auto === false && /離線作曲器/.test(s.json.blocked ?? ""), s.json?.blocked);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const offlinePage = await context.newPage();
    watch(offlinePage, "offline");
    await offlinePage.goto(`${BASE}/p/${offlineId}/process`, { waitUntil: "networkidle" });
    await offlinePage.waitForSelector('[data-testid="scene-still"]', { timeout: RENDER_TIMEOUT });
    await offlinePage.waitForTimeout(4000);
    check("the design overview sends nothing for it and offers no button", stub.log().length === 0 && (await offlinePage.locator('[data-testid="scene-review-ask"]').count()) === 0 && (await reviewLine(offlinePage).count()) === 0, `requests=${stub.log().length}`);
    await offlinePage.close();

    // --- 2. a program Claude wrote: looked at once, on its own
    const id = await makeSong("看成品之歌");
    let project = (await api("GET", `/api/projects/${id}`)).json;
    const written = { ...project.plan, sceneProgram: { ...project.plan.sceneProgram, engine: "claude", model: "claude-stub", check: undefined, createdAt: new Date().toISOString() } };
    const patched = await api("PATCH", `/api/projects/${id}`, { plan: written });
    check("the song carries a program marked as Claude's", patched.status === 200 && patched.json?.plan?.sceneProgram?.engine === "claude", `${patched.status} ${patched.json?.error ?? ""}`);
    s = await api("GET", `/api/projects/${id}/visual-review`);
    const frames = s.json?.frames ?? [];
    const sections = patched.json.plan.sections;
    const inside = frames.every((f) => {
      const sec = sections.find((x) => x.id === f.sectionId);
      return sec && f.t >= sec.start && f.t < sec.end;
    });
    check("a review is due: one moment per arc state, each inside its section", s.json?.auto === true && s.json?.eligible === true && frames.length >= 2 && frames.length <= 4 && inside, JSON.stringify(frames));

    const NOTES = "主角在一側、歌詞在另一側，副歌打開得夠。";
    stub.queue({ text: JSON.stringify({ seen: "一個清楚的主角形狀，歌詞在留白裡。", verdict: "keep", notes: NOTES, program: null }) });
    const page = await context.newPage();
    watch(page, "review");
    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="scene-panel"]', { timeout: 30000 });
    await page.locator('[data-testid="scene-panel"]').scrollIntoViewIfNeeded();
    // while it works the page says so
    const working = await page
      .waitForSelector('[data-testid="scene-review"][data-review-phase="rendering"], [data-testid="scene-review"][data-review-phase="sending"]', { timeout: RENDER_TIMEOUT })
      .then((el) => el.textContent())
      .catch(() => null);
    check("the page says the designer is being shown the frames", !!working && /實際畫面/.test(working), working ?? "");
    await shot(page, "review-01-working");
    await page.waitForSelector('[data-testid="scene-review"][data-review-verdict="keep"][data-review-phase="idle"]', { timeout: RENDER_TIMEOUT });
    const keepText = await reviewLine(page).textContent();
    check("the page says what came of it", keepText === `看成品：設計師看過 ${frames.length} 張實際畫面，沒有修改。${NOTES}`, keepText ?? "");
    await shot(page, "review-02-kept");

    const req = stub.log()[0] ?? { images: [], labels: [], prompt: "" };
    check("the stub received exactly one request", stub.log().length === 1, `requests=${stub.log().length}`);
    check("…with one JPEG per arc state, 1280 px wide in the output's 16:9", req.images.length === frames.length && req.images.every((i) => i.mediaType === "image/jpeg" && i.size?.width === 1280 && i.size?.height === 720), JSON.stringify(req.images.map((i) => ({ type: i.mediaType, ...i.size, kb: Math.round(i.bytes / 1024) }))));
    const distinct = new Set(req.images.map((i) => i.data.toString("base64"))).size;
    check("…that are real, different pictures", req.images.every((i) => i.bytes > 8000) && distinct === req.images.length, `kb=${req.images.map((i) => Math.round(i.bytes / 1024)).join(",")} distinct=${distinct}`);
    check("…each under its label, before the prompt", req.labels.length === frames.length && req.labels.every((l, i) => l.startsWith(`成品畫面 ${i + 1}：`) && l.includes(`（${frames[i].sectionId}，`)), req.labels.join(" | "));
    check("…with the program and the review rules in the prompt", req.prompt.includes("# 看成品") && req.prompt.includes("原本通過的檢查項目不能變少") && req.prompt.includes(project.plan.sceneProgram.source.slice(0, 120)), `prompt ${req.prompt.length} chars`);
    check("…as a structured, streamed request with the key in a header", req.structured === true && req.stream === true && req.key === true && req.keyInUrl === false);
    if (SHOTS) req.images.forEach((img, i) => fs.writeFileSync(path.join(SHOTS, `review-frame-${i + 1}-${frames[i].state}.jpg`), img.data));

    project = (await api("GET", `/api/projects/${id}`)).json;
    check("the project stores the review on the program", project.plan.sceneProgram.review?.verdict === "keep" && project.plan.sceneProgram.review?.frames === frames.length && project.plan.sceneProgram.review?.notes === NOTES, JSON.stringify(project.plan.sceneProgram.review));
    s = await api("GET", `/api/projects/${id}/visual-review`);
    check("…and it is not due again", s.json?.auto === false && s.json?.eligible === true && s.json?.running === false);

    // --- 3. a reload does not pay again
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="scene-still"]', { timeout: RENDER_TIMEOUT });
    await page.waitForTimeout(6000);
    check("a reload shows the stored line and sends nothing", stub.log().length === 1 && (await reviewLine(page).textContent()) === keepText, `requests=${stub.log().length}`);

    // --- 4. the operator asks again: a corrected program replaces the seen one
    const before = project.plan.sceneProgram;
    const MARK = "\n// reviewed: the designer looked at the frames\n";
    const draft = { title: before.title, concept: before.concept, rationale: "看成品後修正。", source: before.source + MARK, keyMoment: before.keyMoment ?? null, sections: before.sections };
    stub.queue({ text: JSON.stringify({ seen: "主歌的主角壓到歌詞旁邊。", verdict: "revise", notes: "主歌的主角往外移了一點。", program: draft }) });
    await page.locator('[data-testid="scene-panel"]').scrollIntoViewIfNeeded();
    const ask = page.locator('[data-testid="scene-review-ask"]');
    check("the button offers another look", (await ask.textContent()) === "請設計師再看一次成品" && (await ask.isEnabled()));
    const stillBefore = await page.locator('[data-testid="scene-still"]').getAttribute("src");
    await ask.click();
    await page.waitForSelector('[data-testid="scene-review"][data-review-verdict="revised"][data-review-phase="idle"]', { timeout: RENDER_TIMEOUT });
    const revisedText = await reviewLine(page).textContent();
    check("the page says the picture was corrected once", revisedText === `看成品：設計師看過 ${frames.length} 張實際畫面後修正了一次。主歌的主角往外移了一點。`, revisedText ?? "");
    project = (await api("GET", `/api/projects/${id}`)).json;
    const after = project.plan.sceneProgram;
    check("the corrected program is stored (Claude's, checked again, switched on)", after.source.endsWith(MARK.trimEnd()) || after.source.includes("// reviewed"), `engine=${after.engine} model=${after.model}`);
    check("…with its review and a fresh self-check line", after.engine === "claude" && after.review?.verdict === "revised" && after.enabled !== false && /^畫面自我檢查：通過 \d+／\d+ 項/.test(after.check?.summary ?? ""), after.check?.summary);
    check("the stub saw the second request", stub.log().length === 2 && stub.log()[1].images.length === frames.length);
    await page.waitForFunction((old) => document.querySelector('[data-testid="scene-still"]')?.getAttribute("src") !== old, stillBefore, { timeout: RENDER_TIMEOUT }).catch(() => {});
    const stillAfter = await page.locator('[data-testid="scene-still"]').getAttribute("src");
    check("the key still was rendered again for the corrected program", !!stillAfter && stillAfter !== stillBefore);
    await shot(page, "review-03-revised");

    // --- 5. a refused turn: recorded as failed, the program stays, the button remains
    stub.queue({ refusal: true });
    await page.locator('[data-testid="scene-review-ask"]').click();
    await page.waitForSelector('[data-testid="scene-review"][data-review-verdict="failed"][data-review-phase="idle"]', { timeout: RENDER_TIMEOUT });
    const failedText = await reviewLine(page).textContent();
    project = (await api("GET", `/api/projects/${id}`)).json;
    check("a refused turn says so and keeps the program", /^看成品沒有完成：/.test(failedText ?? "") && project.plan.sceneProgram.source === after.source && project.plan.sceneProgram.review?.verdict === "failed", failedText ?? "");
    check("…and the button can ask again", await page.locator('[data-testid="scene-review-ask"]').isEnabled());
    await shot(page, "review-04-failed");

    // --- 6. a 390 px screen
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const small = await phone.newPage();
    watch(small, "phone");
    await small.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await small.waitForSelector('[data-testid="scene-review"]', { timeout: RENDER_TIMEOUT });
    await small.locator('[data-testid="scene-review"]').scrollIntoViewIfNeeded();
    const fit = await small.evaluate(() => {
      const box = (id) => {
        const r = document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect();
        return r ? { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right) } : null;
      };
      return { scroll: document.scrollingElement.scrollWidth, button: box("scene-review-ask"), neighbour: box("scene-regenerate") };
    });
    // the button sits beside 「重新產生畫面…」 at the same size, inside the screen
    check("the panel fits a 390 px screen", fit.scroll <= 390 && !!fit.button && !!fit.neighbour && fit.button.right <= 390 && fit.button.h === fit.neighbour.h, JSON.stringify(fit));
    await shot(small, "review-05-phone");
    await small.waitForTimeout(3000);
    check("opening the song elsewhere does not pay again", stub.log().length === 3, `requests=${stub.log().length}`);
    await phone.close();

    // --- 7. only this site's pages may ask
    const cross = await api("POST", `/api/projects/${id}/visual-review`, { stamp: "x", frames: [] }, { origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    check("a cross-site POST is refused", cross.status === 403, `${cross.status} ${cross.json?.error ?? ""}`);
    check("no key, frame or prompt reached the browser's errors", problems.length === 0, problems.slice(0, 3).join(" | "));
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
