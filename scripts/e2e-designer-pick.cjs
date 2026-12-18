// End-to-end check of 「請設計師挑一張」 in a real browser, against a production server and this
// repo's stubs (scripts/claude-stub.cjs and scripts/image-stub.cjs, both started in-process here).
// Never calls a real API.
//
//   NEXT_DIST_DIR=.next-pick npm run build
//   LRCLIB_STUB_PORT=3505 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-pick LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3505/lrclib/api \
//   ANTHROPIC_API_KEY=test ANTHROPIC_BASE_URL=http://127.0.0.1:3507 \
//   GEMINI_API_KEY=test AI_BACKGROUND_TEST_BASE_URL=http://127.0.0.1:3506 \
//   NEXT_DIST_DIR=.next-pick npx next start -p 3504
//   BASE=http://localhost:3504 CLAUDE_STUB_PORT=3507 IMAGE_STUB_PORT=3506 SHOTS=/tmp/shots node scripts/e2e-designer-pick.cjs
//
// Then the "no Claude key: no button" phase: stop the server, start it again on the same data dir
// WITHOUT ANTHROPIC_API_KEY (and without ANTHROPIC_BASE_URL), and run
//   PHASE=nokey BASE=http://localhost:3504 node scripts/e2e-designer-pick.cjs
// (the first phase leaves a song id in $TMPDIR/livelyrics-e2e-designer-pick.json).
//
// Phase 1 checks: three stills generated through the image stub; the panel offers the button with its
// cost line; a press (from the keyboard) shows a status line with the button off, and the Claude stub
// receives exactly one request with exactly the kept stills' stored bytes as images, each under its id,
// the design summary and the stage rules, and no lyric line, title or artist; no image is generated and
// the image quota does not move; the recommended card gets the badge, every card its note, the summary
// sits under the button; the project stores the answer; a reload keeps it without asking again;
// 「只用推薦的這張」 switches the other stills off (stored assets); the panel fits 390 px; deleting a
// still makes the answer stale (no badge, no notes); a refused turn is reported and stores nothing; one
// still disables the button with its reason, none removes it; a cross-site POST is refused.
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
const { createClaudeStub } = require("./claude-stub.cjs");
const { createImageStub } = require("./image-stub.cjs");

const BASE = process.env.BASE || "http://localhost:3504";
const CLAUDE_STUB_PORT = Number(process.env.CLAUDE_STUB_PORT || 3507);
const IMAGE_STUB_PORT = Number(process.env.IMAGE_STUB_PORT || 3506);
const PHASE = process.env.PHASE || "pick";
const SHOTS = process.env.SHOTS || "";
const REPO = path.resolve(__dirname, "..");
const STATE_FILE = path.join(os.tmpdir(), "livelyrics-e2e-designer-pick.json");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
const TITLE = "挑圖測試之歌";
const ARTIST = "測試樂團";
// software WebGL: the design overview takes a while to settle
const PAGE_TIMEOUT = 120_000;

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

/** A song designed without Claude (a free run), keeping `stills` generated backgrounds. */
async function makeSong(stills) {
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
  for (let i = 0; i < stills; i++) {
    const made = await api("POST", `/api/projects/${project.id}/ai-backgrounds`, { expectCalls: i });
    if (made.status !== 200) throw new Error(`still ${i + 1}: ${made.status} ${made.text.slice(0, 200)}`);
  }
  const lyrics = lrc
    .split("\n")
    .map((l) => l.replace(/^\[[^\]]*\]/, "").trim())
    .filter((l) => l.length >= 2);
  return { id: project.id, lyrics };
}

const stillsOf = (assets) => (assets ?? []).filter((a) => a.origin === "ai-background" && !a.motionOf);

function watch(page, label) {
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    // software GL chatter (the LED safety readback) is not this feature's
    if (/GL Driver Message|READ-usage buffer|too many errors|WebGL/i.test(m.text())) return;
    // the refused turn answers 502 on purpose: the browser notes the failed request, the page reports it
    if (/Failed to load resource/.test(m.text()) && /\/ai-backgrounds\/pick$/.test(m.location().url ?? "")) return;
    problems.push(`[${label}] console: ${m.text().slice(0, 200)}`);
  });
}

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.locator('[data-testid="ai-backgrounds"]').scrollIntoViewIfNeeded().catch(() => {});
  await page.screenshot({ path: path.join(SHOTS, `${name}.jpg`), type: "jpeg", quality: 85 });
}

const box = (page) => page.locator('[data-testid="designer-pick"]');
const askButton = (page) => page.locator("[data-pick-ask]");
const onlyButton = (page) => page.locator("[data-pick-only]");

async function openPanel(page, id) {
  await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="ai-backgrounds"] [data-ai-counts], [data-testid="ai-backgrounds"] [data-ai-disabled]', { timeout: PAGE_TIMEOUT });
  await page.locator('[data-testid="ai-backgrounds"]').scrollIntoViewIfNeeded();
}

async function phasePick() {
  const claude = createClaudeStub();
  const images = createImageStub();
  await claude.listen(CLAUDE_STUB_PORT);
  await images.listen(IMAGE_STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const status = await api("GET", "/api/status");
    check("the server has a Claude key (the stub's)", status.status === 200 && status.json?.claude === true, `claude=${status.json?.claude}`);

    // --- 1. a song that keeps three stills
    const song = await makeSong(3);
    const base = `/api/projects/${song.id}/ai-backgrounds`;
    console.log(`song ${song.id}`);
    let s = await api("GET", base);
    const stills = stillsOf(s.json?.assets);
    const ids = stills.map((a) => a.id);
    check("three stills were generated through the image stub", s.status === 200 && stills.length === 3 && s.json.calls === 3 && images.log().length === 3, `kept=${s.json?.kept} calls=${s.json?.calls} requests=${images.log().length}`);
    check("the status offers a pick: enabled, nothing stored, nothing blocked", s.json?.pick?.enabled === true && s.json.pick.running === false && !s.json.pick.blocked && !s.json.pick.result, JSON.stringify(s.json?.pick));
    check("nothing was sent to Claude so far", claude.log().length === 0, `requests=${claude.log().length}`);
    const stored = [];
    for (const a of stills) stored.push(Buffer.from(await (await fetch(`${BASE}/api/projects/${song.id}/assets/${a.id}`)).arrayBuffer()));

    // --- 2. the panel offers the button
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    watch(page, "pick");
    await openPanel(page, song.id);
    await box(page).waitFor({ timeout: PAGE_TIMEOUT });
    check("the panel offers 「請設計師挑一張」", (await askButton(page).textContent()) === "請設計師挑一張" && (await askButton(page).isEnabled()));
    check("…and says what a press costs", ((await page.locator("[data-pick-cost]").textContent()) ?? "").trim() === "會用一次 Claude API，不會生成新圖。", (await page.locator("[data-pick-cost]").textContent()) ?? "");
    check("…with nothing claimed yet: no badge, no note, no second button", (await page.locator("[data-pick-note]").count()) === 0 && (await onlyButton(page).count()) === 0 && (await box(page).getAttribute("data-pick-state")) === "none");
    const live = page.locator("[data-pick-status]");
    check("the status is a polite live region", (await live.getAttribute("role")) === "status" && (await live.getAttribute("aria-live")) === "polite");
    await shot(page, "pick-01-offer");

    // --- 3. a press from the keyboard: a status line while it runs, then the answer
    const NOTES = ["構圖可以，但光的位置壓到歌詞。", "暗部乾淨，下方留給歌詞的空間最完整。", "亮的細節鋪滿整張，字會被吃掉。"];
    const SUMMARY = "第二張的明暗最單純，歌詞站得住，也最像這首歌的世界。";
    const verdict = { best: ids[1], verdicts: ids.map((id, i) => ({ id, keep: i !== 2, note: NOTES[i] })), summary: SUMMARY };
    claude.queue({ text: JSON.stringify(verdict), delayMs: 2500 });
    await askButton(page).focus();
    check("the button takes keyboard focus", await askButton(page).evaluate((el) => document.activeElement === el));
    await page.keyboard.press("Enter");
    await page.waitForSelector('[data-testid="designer-pick"][data-pick-state="running"]', { timeout: 15000 });
    const runningText = ((await live.textContent()) ?? "").trim();
    check("while it runs the page says so and the button is off", /設計師正在看這幾張背景圖/.test(runningText) && (await askButton(page).isDisabled()), runningText);
    await shot(page, "pick-02-running");
    await page.waitForSelector('[data-testid="designer-pick"][data-pick-state="current"]', { timeout: 60000 });

    // --- 4. what the stub received
    const req = claude.log()[0] ?? { images: [], labels: [], prompt: "", system: "" };
    check("the Claude stub received exactly one request", claude.log().length === 1, `requests=${claude.log().length}`);
    check(
      "…with exactly the kept stills' stored bytes as images, in order",
      req.images.length === 3 && req.images.every((img, i) => img.mediaType === stills[i].mimeType && img.data.equals(stored[i])),
      JSON.stringify(req.images.map((img, i) => ({ type: img.mediaType, bytes: img.bytes, stored: stored[i]?.length }))),
    );
    check("…each under its id, before the prompt", req.labels.length === 3 && req.labels.every((l, i) => l === `背景圖 ${i + 1}（id ${ids[i]}）`), req.labels.join(" | "));
    check("…with the design summary and how a still is used on stage", req.prompt.includes("# 這首歌的設計（摘要）") && req.prompt.includes("LED 牆或投影幕") && req.prompt.includes("歌詞會疊在圖的上面") && req.prompt.includes("文字、人臉、商標") && ids.every((id) => req.prompt.includes(id)), `prompt ${req.prompt.length} chars`);
    const words = [req.system, ...req.labels, req.prompt].join("\n");
    // whole lines, and their phrases (the offline designer's concept quotes the hook)
    const phrases = song.lyrics.flatMap((l) => l.split(/\s+/)).filter((w) => w.length >= 4);
    const leaked = [...new Set([TITLE, ARTIST, ...song.lyrics, ...phrases, ...stills.map((a) => a.name)])].filter((w) => words.includes(w));
    check("…and no lyric line or phrase, title, artist or asset name", words.length > 200 && leaked.length === 0, leaked.join(" / "));
    check("…the concept reached Claude with the quoted hook taken out", /- 主視覺概念：.*（歌詞）/.test(req.prompt), (req.prompt.match(/- 主視覺概念：.{0,40}/) ?? [""])[0]);
    check("…as a structured, streamed request with the key in a header", req.structured === true && req.stream === true && req.key === true && req.keyInUrl === false);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, "pick-prompt.txt"), `${req.system}\n\n---\n\n${req.labels.join("\n")}\n\n---\n\n${req.prompt}\n`);
    }
    s = await api("GET", base);
    check("no image was generated and the image quota did not move", images.log().length === 3 && s.json.calls === 3 && s.json.kept === 3, `requests=${images.log().length} calls=${s.json.calls}`);

    // --- 5. the page: badge, notes, summary
    const card = (id) => page.locator(`[data-ai-still="${id}"]`);
    const noteOf = async (id) => ((await card(id).locator("[data-pick-note]").textContent()) ?? "").trim();
    check("the recommended still's card carries the badge and its note", (await card(ids[1]).locator('[data-pick-note="best"]').count()) === 1 && (await noteOf(ids[1])) === `設計師推薦${NOTES[1]}`, await noteOf(ids[1]));
    check("the other cards carry their notes, and only one badge exists", (await noteOf(ids[0])) === `可以留著${NOTES[0]}` && (await noteOf(ids[2])) === `建議關掉${NOTES[2]}` && (await page.locator('[data-pick-note="best"]').count()) === 1, `${await noteOf(ids[0])} | ${await noteOf(ids[2])}`);
    const summary = ((await page.locator("[data-pick-summary]").textContent()) ?? "").trim();
    check("the summary sits under the button", summary === `設計師推薦「${stills[1].name}」。${SUMMARY}`, summary);
    const order = await page.evaluate(() => {
      const y = (sel) => document.querySelector(sel)?.getBoundingClientRect().top ?? -1;
      return { button: y("[data-pick-ask]"), summary: y("[data-pick-summary]") };
    });
    check("…below it on the page", order.summary > order.button && order.button >= 0, JSON.stringify(order));
    check("the button is offered again, with keyboard focus kept", (await askButton(page).isEnabled()) && (await askButton(page).evaluate((el) => document.activeElement === el)));
    check("nothing was switched: all three stills are still on stage", stillsOf(s.json.assets).every((a) => a.stageOff !== true));
    await shot(page, "pick-03-answer");

    // --- 6. the project stores it
    let project = (await api("GET", `/api/projects/${song.id}`)).json;
    const kept = project.aiBackgroundPick?.result;
    check(
      "the project stores the answer with the stills it was made for",
      kept?.best === ids[1] && JSON.stringify(kept?.verdicts) === JSON.stringify(verdict.verdicts) && kept?.summary === SUMMARY && JSON.stringify(kept?.stills) === JSON.stringify(stills.map((a) => ({ id: a.id, file: a.file }))) && Number.isFinite(Date.parse(kept?.at)),
      JSON.stringify(kept),
    );
    check("…and no lease is left", !project.aiBackgroundPick?.lease && s.json.pick?.running === false && JSON.stringify(s.json.pick?.result) === JSON.stringify(kept));

    // --- 7. a reload keeps it, and pays nothing
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="designer-pick"][data-pick-state="current"]', { timeout: PAGE_TIMEOUT });
    await page.locator('[data-testid="ai-backgrounds"]').scrollIntoViewIfNeeded();
    check("a reload keeps the badge, the notes and the summary", (await noteOf(ids[1])) === `設計師推薦${NOTES[1]}` && (await page.locator("[data-pick-note]").count()) === 3 && ((await page.locator("[data-pick-summary]").textContent()) ?? "").trim() === summary);
    check("…without asking Claude again", claude.log().length === 1, `requests=${claude.log().length}`);

    // --- 8. 「只用推薦的這張」
    check("「只用推薦的這張」 is offered while other stills are on", (await onlyButton(page).count()) === 1 && (await onlyButton(page).textContent()) === "只用推薦的這張" && (await onlyButton(page).isEnabled()));
    await onlyButton(page).click();
    await onlyButton(page).waitFor({ state: "detached", timeout: 20000 });
    project = (await api("GET", `/api/projects/${song.id}`)).json;
    const stage = Object.fromEntries(stillsOf(project.assets).map((a) => [a.id, a.stageOff !== true]));
    check("the stored assets: the recommended still on, the others off", stage[ids[0]] === false && stage[ids[1]] === true && stage[ids[2]] === false, JSON.stringify(stage));
    check("the cards show it, and the answer still stands", (await card(ids[0]).getAttribute("data-stage")) === "off" && (await card(ids[1]).getAttribute("data-stage")) === "on" && (await card(ids[2]).getAttribute("data-stage")) === "off" && (await box(page).getAttribute("data-pick-state")) === "current" && (await page.locator("[data-pick-note]").count()) === 3);
    const doneText = ((await live.textContent()) ?? "").trim();
    check("the page says what it did, and that it can be undone", /舞台現在只用「AI 背景圖 2」/.test(doneText) && /隨時可以再打開/.test(doneText), doneText);
    check("…with no further Claude request and no image request", claude.log().length === 1 && images.log().length === 3);
    await shot(page, "pick-04-only-best");
    // reversible with the card's own switch
    await card(ids[0]).getByRole("switch", { name: /用在舞台/ }).click();
    await page.waitForSelector(`[data-ai-still="${ids[0]}"][data-stage="on"]`, { timeout: 15000 });
    check("a card's own switch turns a still back on, and the second button returns", (await onlyButton(page).count()) === 1);

    // --- 9. a 390 px screen
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const small = await phone.newPage();
    watch(small, "phone");
    await openPanel(small, song.id);
    await small.waitForSelector('[data-testid="designer-pick"][data-pick-state="current"]', { timeout: PAGE_TIMEOUT });
    await box(small).scrollIntoViewIfNeeded();
    const fit = await small.evaluate(() => {
      const rect = (sel) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        return r ? { left: Math.round(r.left), right: Math.round(r.right), h: Math.round(r.height) } : null;
      };
      const notes = [...document.querySelectorAll("[data-pick-note]")].map((el) => Math.round(el.getBoundingClientRect().right));
      return { scroll: document.scrollingElement.scrollWidth, box: rect('[data-testid="designer-pick"]'), ask: rect("[data-pick-ask]"), only: rect("[data-pick-only]"), notes };
    });
    check(
      "the panel fits a 390 px screen: no sideways scroll, both buttons and every note inside, touch-sized buttons",
      fit.scroll <= 390 && !!fit.box && fit.box.left >= 0 && fit.box.right <= 390 && !!fit.ask && fit.ask.right <= 390 && fit.ask.h >= 44 && !!fit.only && fit.only.right <= 390 && fit.only.h >= 44 && fit.notes.length === 3 && fit.notes.every((r) => r <= 390),
      JSON.stringify(fit),
    );
    await shot(small, "pick-05-phone");
    check("opening the song elsewhere asks nothing", claude.log().length === 1, `requests=${claude.log().length}`);
    await phone.close();

    // --- 10. deleting a still makes the answer stale
    await card(ids[2]).getByRole("button", { name: /^刪除「/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除", exact: true }).click();
    await page.waitForSelector(`[data-ai-still="${ids[2]}"]`, { state: "detached", timeout: 20000 });
    await page.waitForSelector('[data-testid="designer-pick"][data-pick-state="stale"]', { timeout: 15000 });
    const staleText = ((await page.locator("[data-pick-stale]").textContent()) ?? "").trim();
    check("after deleting a still the answer is not shown as current: no badge, no note, no summary", (await page.locator("[data-pick-note]").count()) === 0 && (await page.locator("[data-pick-summary]").count()) === 0 && (await onlyButton(page).count()) === 0, `notes=${await page.locator("[data-pick-note]").count()}`);
    check("…and the page says the advice no longer applies", staleText === "背景圖有變動，上次的建議已經不適用。", staleText);
    project = (await api("GET", `/api/projects/${song.id}`)).json;
    check("…the stored answer is untouched (it is the set that changed)", project.aiBackgroundPick?.result?.best === ids[1] && project.aiBackgroundPick.result.stills.length === 3 && stillsOf(project.assets).length === 2);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="designer-pick"][data-pick-state="stale"]', { timeout: PAGE_TIMEOUT });
    await page.locator('[data-testid="ai-backgrounds"]').scrollIntoViewIfNeeded();
    check("a reload keeps it stale, with the button ready for another look", (await page.locator("[data-pick-note]").count()) === 0 && (await askButton(page).isEnabled()));
    await shot(page, "pick-06-stale");

    // --- 11. a refused turn: reported, nothing stored
    claude.queue({ refusal: true });
    await askButton(page).click();
    await page.waitForFunction(() => (document.querySelector("[data-pick-error]")?.textContent ?? "").trim().length > 0, null, { timeout: 60000 });
    const refused = ((await page.locator("[data-pick-error]").textContent()) ?? "").trim();
    project = (await api("GET", `/api/projects/${song.id}`)).json;
    check("a refused turn is reported in plain words", /^設計師沒有挑成：/.test(refused) && /婉拒/.test(refused) && /沒有存下任何建議/.test(refused), refused);
    check("…stores nothing new and leaves no lease", project.aiBackgroundPick?.result?.at === kept.at && !project.aiBackgroundPick?.lease && claude.log().length === 2, `requests=${claude.log().length}`);
    await page.waitForFunction(() => document.querySelector("[data-pick-ask]")?.disabled === false, null, { timeout: 20000 });
    check("…and the button can ask again", await askButton(page).isEnabled());
    await shot(page, "pick-07-refused");

    // --- 12. an answer about another picture is refused the same way
    claude.queue({ text: JSON.stringify({ best: ids[2], verdicts: [ids[0], ids[1]].map((id) => ({ id, keep: true, note: "好。" })), summary: "都好。" }) });
    const wrong = await api("POST", `${base}/pick`);
    project = (await api("GET", `/api/projects/${song.id}`)).json;
    check("an answer naming a still that was not sent is a failure, nothing stored", wrong.status === 502 && /不在這次送出的圖片/.test(wrong.json?.error ?? "") && project.aiBackgroundPick?.result?.at === kept.at, `${wrong.status} ${wrong.json?.error ?? ""}`);

    // --- 13. a fresh answer for the two stills left replaces the stale one
    claude.queue({ text: JSON.stringify({ best: ids[0], verdicts: [ids[0], ids[1]].map((id, i) => ({ id, keep: true, note: NOTES[i] })), summary: "兩張都能用，第一張比較安靜。" }) });
    await askButton(page).click();
    await page.waitForSelector('[data-testid="designer-pick"][data-pick-state="current"]', { timeout: 60000 });
    const last = claude.log().at(-1);
    check("asking again sends the two stills left and moves the badge", last.images.length === 2 && (await card(ids[0]).locator('[data-pick-note="best"]').count()) === 1 && (await page.locator("[data-pick-note]").count()) === 2, `images=${last.images.length}`);

    // --- 14. one still: the button explains itself; none: it is gone
    await card(ids[1]).getByRole("button", { name: /^刪除「/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除", exact: true }).click();
    await page.waitForSelector(`[data-ai-still="${ids[1]}"]`, { state: "detached", timeout: 20000 });
    await page.waitForFunction(() => document.querySelector("[data-pick-ask]")?.disabled === true, null, { timeout: 15000 });
    const reason = ((await page.locator("[data-pick-blocked]").textContent()) ?? "").trim();
    check("with one still the button is off and says why", (await askButton(page).isDisabled()) && reason === "至少要保留 2 張背景圖，才能請設計師挑。" && (await page.locator("[data-pick-note]").count()) === 0, reason);
    const requests = claude.log().length;
    const few = await api("POST", `${base}/pick`);
    check("…and the server refuses a press without asking Claude", few.status === 409 && /至少要保留 2 張/.test(few.json?.error ?? "") && claude.log().length === requests, `${few.status} ${few.json?.error ?? ""}`);
    await shot(page, "pick-08-one-still");
    await card(ids[0]).getByRole("button", { name: /^刪除「/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "刪除", exact: true }).click();
    await page.waitForSelector(`[data-ai-still="${ids[0]}"]`, { state: "detached", timeout: 20000 });
    await box(page).waitFor({ state: "detached", timeout: 15000 });
    check("without stills the control is not shown at all", (await box(page).count()) === 0 && (await askButton(page).count()) === 0);

    // --- 15. only this site's pages may ask
    const cross = await api("POST", `${base}/pick`, undefined, { origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    check("a cross-site POST is refused", cross.status === 403 && claude.log().length === requests, `${cross.status} ${cross.json?.error ?? ""}`);
    check("the browser reported no errors", problems.length === 0, problems.slice(0, 3).join(" | "));

    // for the no-key phase: a song that keeps two stills and a current answer
    const second = await makeSong(2);
    const two = stillsOf((await api("GET", `/api/projects/${second.id}/ai-backgrounds`)).json?.assets).map((a) => a.id);
    claude.queue({ text: JSON.stringify({ best: two[0], verdicts: two.map((id, i) => ({ id, keep: true, note: NOTES[i] })), summary: "第一張比較安靜。" }) });
    const picked = await api("POST", `/api/projects/${second.id}/ai-backgrounds/pick`);
    check("a second song keeps two stills and an answer (for the no-key phase)", picked.status === 200 && picked.json?.pick?.result?.best === two[0], `${picked.status} ${picked.json?.error ?? ""}`);
    fs.writeFileSync(STATE_FILE, JSON.stringify({ id: second.id, best: two[0], stills: two }));
    console.log(`state saved to ${STATE_FILE}`);
  } finally {
    await browser.close();
    await claude.close();
    await images.close();
  }
}

async function phaseNoKey() {
  const state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  const status = await api("GET", "/api/status");
  check("the server has no Claude key", status.status === 200 && status.json?.claude === false, `claude=${status.json?.claude}`);
  const s = await api("GET", `/api/projects/${state.id}/ai-backgrounds`);
  check("the status says the pick is off, and still carries the stored answer", s.status === 200 && s.json?.pick?.enabled === false && s.json.pick.running === false && /沒有連接 Claude/.test(s.json.pick.blocked ?? "") && s.json.pick.result?.best === state.best, JSON.stringify(s.json?.pick));
  const r = await api("POST", `/api/projects/${state.id}/ai-backgrounds/pick`);
  check("POST is refused without a key", r.status === 409 && /沒有連接 Claude/.test(r.json?.error ?? ""), `${r.status} ${r.json?.error ?? ""}`);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    watch(page, "nokey");
    await openPanel(page, state.id);
    await page.waitForSelector(`[data-ai-still="${state.stills[0]}"]`, { timeout: PAGE_TIMEOUT });
    await page.waitForSelector('[data-pick-note="best"]', { timeout: 30000 });
    check("without a key the button is not shown at all", (await askButton(page).count()) === 0 && (await page.locator("[data-pick-cost]").count()) === 0);
    check("…while the stored answer is still shown on the cards", (await page.locator(`[data-ai-still="${state.best}"] [data-pick-note="best"]`).count()) === 1 && (await page.locator("[data-pick-summary]").count()) === 1);
    await shot(page, "pick-09-no-key");
    check("the browser reported no errors", problems.length === 0, problems.slice(0, 3).join(" | "));
  } finally {
    await browser.close();
  }
}

(async () => {
  try {
    if (PHASE === "nokey") await phaseNoKey();
    else await phasePick();
  } catch (err) {
    check("run finished", false, err instanceof Error ? err.stack : String(err));
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
