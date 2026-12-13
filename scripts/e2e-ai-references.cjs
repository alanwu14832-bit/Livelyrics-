// End-to-end check of AI 背景圖's reference pictures (round 32) in a real browser, against a production
// server and this repo's image stub (scripts/image-stub.cjs, started in-process here). Never calls a
// real image API.
//
//   NEXT_DIST_DIR=.next-ref npm run build
//   LRCLIB_STUB_PORT=3475 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-refs LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3475/lrclib/api \
//   GEMINI_API_KEY=test AI_BACKGROUND_TEST_BASE_URL=http://127.0.0.1:3476 \
//   NEXT_DIST_DIR=.next-ref npx next start -p 3374
//   BASE=http://localhost:3374 STUB_PORT=3476 SHOTS=/tmp/shots node scripts/e2e-ai-references.cjs
//
// Checks: a song with no pictures shows no switch; a song with mood board pictures shows the switch
// off, with exactly the pictures that would be sent and what the two positions mean; a press with it
// off sends the text alone to the cheapest model; with it on the stub receives the pictures as inline
// data on the model that handles references, the prompt says what they are for, and the page says the
// still referenced them; the choice survives a reload; the panel fits a 390 px screen.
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

const BASE = process.env.BASE || "http://localhost:3374";
const STUB_PORT = Number(process.env.STUB_PORT || 3476);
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

async function addMood(id, file) {
  const bytes = fs.readFileSync(path.join(REPO, "fixtures/visuals", file));
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: "image/jpeg" }), file);
  form.set("meta", JSON.stringify({ width: 600, height: 600 }));
  const res = await fetch(`${BASE}/api/projects/${id}/moodboard`, { method: "POST", body: form });
  if (!res.ok) throw new Error(`mood board upload: ${res.status} ${await res.text()}`);
  return { id: (await res.json()).image.id, bytes: bytes.length };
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

const panel = (page) => page.locator('[data-testid="ai-backgrounds"]');

/** Press 生成 and wait for the press to end (the notice names the new still, or an error shows). */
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
  return (await page.locator("[data-ai-status]").textContent()) ?? "";
}

(async () => {
  const stub = createImageStub();
  await stub.listen(STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    // --- 1. a song with no pictures: no switch, the text-only promise
    const bareId = await makeSong("沒有參考圖之歌");
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const bare = await context.newPage();
    watch(bare, "bare");
    await bare.goto(`${BASE}/p/${bareId}/process`, { waitUntil: "networkidle" });
    await bare.waitForSelector("[data-ai-generate]", { timeout: WAIT });
    check("a song with no pictures shows no switch and promises text only", (await bare.locator("[data-ai-references]").count()) === 0 && (await bare.locator("[data-ai-sent]").textContent()) === "只送出曲風、意象與配色的文字描述，不含歌詞、歌名與團名。");
    await bare.close();

    // --- 2. a song with two mood board pictures: the switch, off
    const id = await makeSong("參考圖之歌");
    const first = await addMood(id, "cover.jpg");
    const second = await addMood(id, "still.jpg");
    const page = await context.newPage();
    watch(page, "refs");
    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-ai-references]", { timeout: WAIT });
    await panel(page).scrollIntoViewIfNeeded();
    const box = page.locator("[data-ai-references]");
    const thumbs = await box.locator("img").evaluateAll(async (imgs) => {
      await Promise.all(imgs.map((i) => i.decode().catch(() => {})));
      return imgs.map((i) => ({ w: i.naturalWidth, alt: i.alt }));
    });
    check("the switch is off until the operator turns it on", (await box.getAttribute("data-ai-references")) === "off" && (await page.locator("[data-ai-references-toggle]").getAttribute("aria-checked")) === "false");
    check("it shows exactly the pictures that would be sent", thumbs.length === 2 && thumbs.every((t) => t.w > 0), JSON.stringify(thumbs));
    const offNote = (await page.locator("[data-ai-references-note]").textContent()) ?? "";
    check("off: the page says only the text is sent, and what turning it on would do", (await page.locator("[data-ai-sent]").textContent()) === "只送出曲風、意象與配色的文字描述，不含歌詞、歌名與團名。" && /^關閉中：只送文字描述。/.test(offNote) && /Google Gemini/.test(offNote), offNote);
    await shot(page, "refs-01-off");

    // --- 3. a press with it off: the text alone, the cheapest model
    let mark = stub.log().length;
    const offNotice = await generate(page);
    let sent = stub.log()[mark] ?? { references: [] };
    check("off: the stub received no picture, on the cheapest model", stub.log().length === mark + 1 && sent.references.length === 0 && sent.model === "gemini-3.1-flash-lite-image" && !/References:/.test(sent.prompt), `model=${sent.model} references=${sent.references.length}`);
    check("off: the page does not claim a reference", /已生成 1 張/.test(offNotice) && !/參考/.test(offNotice), offNotice);

    // --- 4. on: the pictures go along, and the page says so before and after
    await page.locator("[data-ai-references-toggle]").click();
    await page.waitForSelector('[data-ai-references="on"]');
    const onNote = (await page.locator("[data-ai-references-note]").textContent()) ?? "";
    check("on: the page names what is sent, to whom, and the printed-name caveat", (await page.locator("[data-ai-sent]").textContent()) === "送出曲風、意象與配色的文字描述，以及下面 2 張參考圖；文字不含歌詞、歌名與團名。" && /這 2 張圖會連同文字描述送到 Google Gemini/.test(onNote) && /圖上如果印有團名或專輯名，也會一起送出/.test(onNote), onNote);
    await shot(page, "refs-02-on");
    mark = stub.log().length;
    const onNotice = await generate(page);
    sent = stub.log()[mark] ?? { references: [] };
    const sizes = sent.references.map((r) => r.bytes).join(",");
    check("on: the stub received both pictures as inline JPEGs, in the order shown", stub.log().length === mark + 1 && sent.references.length === 2 && sent.references.every((r) => r.type === "image/jpeg") && sizes === `${first.bytes},${second.bytes}`, `references=${JSON.stringify(sent.references)}`);
    check("on: the request went to the model that handles references, same output shape", sent.model === "gemini-nano-banana-2.1" && sent.aspectRatio === "16:9", `model=${sent.model} aspect=${sent.aspectRatio}`);
    check("on: the prompt says what the pictures are for", /image 1 is a mood-board picture, image 2 is a mood-board picture/.test(sent.prompt) && /Do not copy or redraw/.test(sent.prompt) && /no people or faces/.test(sent.prompt));
    check("on: the page says the new still referenced the band's pictures", /已生成 1 張/.test(onNotice) && /已參考樂團的圖片。/.test(onNotice), onNotice);
    const project = await (await fetch(`${BASE}/api/projects/${id}`)).json();
    const tags = project.assets.filter((a) => a.origin === "ai-background").map((a) => (a.tags ?? []).join("+"));
    check("the library labels which still was made with them", tags.join(" | ") === "AI 生成 | AI 生成+參考樂團素材", tags.join(" | "));
    await shot(page, "refs-03-generated");

    // --- 5. the choice is remembered on this computer
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForSelector("[data-ai-references]", { timeout: WAIT });
    check("the choice survives a reload", (await page.locator("[data-ai-references]").getAttribute("data-ai-references")) === "on");

    // --- 6. a 390 px screen (another browser profile: off again)
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const small = await phone.newPage();
    watch(small, "phone");
    await small.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await small.waitForSelector("[data-ai-references]", { timeout: WAIT });
    await small.locator("[data-ai-references]").scrollIntoViewIfNeeded();
    const fit = await small.evaluate(() => {
      const r = (sel) => {
        const b = document.querySelector(sel)?.getBoundingClientRect();
        return b ? { right: Math.round(b.right), w: Math.round(b.width), h: Math.round(b.height) } : null;
      };
      return { scroll: document.scrollingElement.scrollWidth, box: r("[data-ai-references]"), toggle: r("[data-ai-references-toggle]") };
    });
    check("another browser starts with it off, and the panel fits a 390 px screen", (await small.locator("[data-ai-references]").getAttribute("data-ai-references")) === "off" && fit.scroll <= 390 && !!fit.box && fit.box.right <= 390 && !!fit.toggle && fit.toggle.right <= 390, JSON.stringify(fit));
    await shot(small, "refs-04-phone");
    await phone.close();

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
