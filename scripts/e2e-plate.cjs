// End-to-end check of AI 背景圖 as the main picture (round 36) in a real browser, against a running
// server and this repo's image stub (scripts/image-stub.cjs, started in-process here, with its busy
// still). Never calls a real image API.
//
//   NEXT_DIST_DIR=.next-plate npm run build
//   LRCLIB_STUB_PORT=3487 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-plate LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3487/lrclib/api \
//   GEMINI_API_KEY=test AI_BACKGROUND_TEST_BASE_URL=http://127.0.0.1:3488 \
//   NEXT_DIST_DIR=.next-plate npx next start -p 3386
//   BASE=http://localhost:3386 STUB_PORT=3488 SHOTS=/tmp/shots node scripts/e2e-plate.cjs
//
// Checks: the panel's 底紋 / 主畫面 choice (a texture by default) is stored in output.backdrop and
// survives a reload; a still asked for as a texture goes to the cheapest model with the near-black
// prompt, one asked for as the main picture goes to Nano Banana 3 with the picture prompt (no lyric,
// title or band name), and falls back in the same price tier; on stage the plate carries the frame
// while the texture is what it was; 390 px fits.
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

const BASE = process.env.BASE || "http://localhost:3386";
const STUB_PORT = Number(process.env.STUB_PORT || 3488);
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


/** A still frame of the stage lab for a stored project (no lyrics, frozen clock), once the still is on screen. */
async function labFrame(page, id, query) {
  await page.goto(`${BASE}/stage-lab?chrome=0&play=0&aq=0&lyrics=0&project=${id}&program=plan&t=30&${query}`, { waitUntil: "load", timeout: WAIT });
  await page.waitForFunction(
    () => {
      const e = document.querySelector("[data-stage-backend]");
      return e && e.getAttribute("data-stage-backend") && e.getAttribute("data-scene-program") !== "pending" && e.getAttribute("data-stage-finish") !== "pending";
    },
    null,
    { timeout: WAIT },
  );
  await page.waitForTimeout(6000);
  // the still fades in over a second of the stage's own clock, which goes on a tenth of a second a frame at the most: a
  // machine that draws two frames a second is still half way there after 6 s, so the frames are counted as well
  await page.evaluate((n) => new Promise((done) => {
    const next = () => (n-- > 0 ? requestAnimationFrame(next) : done());
    next();
  }), 40);
  return { png: await page.screenshot(), background: await page.evaluate(() => document.querySelector("[data-stage-background]")?.getAttribute("data-stage-background") ?? null) };
}

/** Mean luma (0..255) of two frames and their mean absolute difference per channel. */
function compare(page, a, b) {
  return page.evaluate(
    async ([x, y]) => {
      const read = async (b64) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "image/png" }));
        const c = new OffscreenCanvas(bitmap.width, bitmap.height);
        const g = c.getContext("2d");
        g.drawImage(bitmap, 0, 0);
        return g.getImageData(0, 0, bitmap.width, bitmap.height).data;
      };
      const p = await read(x);
      const q = await read(y);
      let diff = 0;
      let la = 0;
      let lb = 0;
      let top = 0;
      const n = p.length / 4;
      for (let i = 0; i < p.length; i += 4) {
        diff += Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]);
        la += 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
        const l = 0.2126 * q[i] + 0.7152 * q[i + 1] + 0.0722 * q[i + 2];
        lb += l;
        if (l > top) top = l;
      }
      return { diff: diff / (n * 3), a: la / n, b: lb / n, top };
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

const stored = async (id) => (await (await fetch(`${BASE}/api/projects/${id}`)).json()).output?.backdrop;

(async () => {
  // a busy, bright still: what a real generated picture may hold, so the two modes differ clearly
  const stub = createImageStub({ still: "busy" });
  await stub.listen(STUB_PORT);
  const browser = await chromium.launch({ args: ARGS });
  try {
    const id = await makeSong("主畫面之歌");
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    watch(page, "panel");
    await page.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-ai-generate]", { timeout: WAIT });
    await panel(page).scrollIntoViewIfNeeded();

    // --- 1. the choice, a texture by default
    const role = page.locator("[data-backdrop-role]");
    await role.waitFor({ timeout: WAIT });
    check("the panel offers 底紋 / 主畫面, 底紋 by default", (await role.getAttribute("data-backdrop-role")) === "texture" && (await role.getByRole("radio", { name: "底紋" }).getAttribute("aria-checked")) === "true" && (await stored(id)) === undefined);
    check("as a texture there are no plate notes", (await page.locator("[data-backdrop-notes]").count()) === 0);

    // --- 2. a still generated as a texture: the cheapest model, the near-black prompt
    let mark = stub.log().length;
    await generate(page);
    let sent = stub.log()[mark] ?? {};
    check("as a texture the request goes to the cheapest model with the near-black prompt", sent.model === "gemini-3.1-flash-lite-image" && /near-black ground/.test(sent.prompt ?? "") && !/a complete picture with depth/.test(sent.prompt ?? ""), `model=${sent.model}`);

    // --- 3. 主畫面: stored, explained, the stage follows
    await role.getByRole("radio", { name: "主畫面" }).click();
    await page.waitForFunction(() => document.querySelector("[data-backdrop-role]")?.getAttribute("data-backdrop-role") === "plate", null, { timeout: WAIT });
    check("choosing 主畫面 stores output.backdrop = plate", (await stored(id)) === "plate");
    const notes = (await page.locator("[data-backdrop-notes]").textContent()) ?? "";
    check("the panel says what changes: the model, the cost, the earlier stills, what shows through", /Nano Banana 3/.test(notes) && /價格相同/.test(notes) && /建議刪掉後重新生成/.test(notes) && /透出背景圖/.test(notes), notes.slice(0, 80));
    await shot(page, "plate-01-panel");

    // --- 4. a still generated as the main picture: Nano Banana 3, the picture prompt, nothing private
    mark = stub.log().length;
    await generate(page);
    sent = stub.log()[mark] ?? {};
    check("as the main picture the request goes to Nano Banana 3, 16:9, lowest thinking", sent.model === "gemini-nano-banana-3" && sent.aspectRatio === "16:9" && sent.thinking === "MINIMAL", `model=${sent.model} thinking=${sent.thinking}`);
    check("its prompt asks for a whole picture with a calm place for the words", /a complete picture with depth/.test(sent.prompt ?? "") && /because the lyrics sit there/.test(sent.prompt ?? "") && !/near-black ground/.test(sent.prompt ?? ""));
    const lrc = fs.readFileSync(path.join(REPO, "fixtures/demo-lyrics.lrc"), "utf8");
    const lines = lrc.split("\n").map((l) => l.replace(/^\[[^\]]*\]/, "").trim()).filter((l) => l.length >= 4);
    check("no lyric, title or band name is in it", !/主畫面之歌|測試樂團/.test(sent.prompt ?? "") && lines.every((l) => !(sent.prompt ?? "").includes(l)));
    mark = stub.log().length;
    stub.queue("model-404");
    await generate(page);
    const hops = stub.log().slice(mark).map((r) => r.model);
    check("a key that cannot reach Nano Banana 3 falls back in the same price tier", hops.join(",") === "gemini-nano-banana-3,gemini-nano-banana-2.1", hops.join(","));

    // --- 5. on stage: the plate is the main picture, under its cap; the texture is what it was
    const lab = await context.newPage();
    watch(lab, "lab");
    await lab.setViewportSize({ width: 960, height: 540 });
    const texture = await labFrame(lab, id, "plate=0");
    const plate = await labFrame(lab, id, "plate=1");
    const own = await labFrame(lab, id, "");
    const none = await labFrame(lab, id, "plate=1&background=0");
    check("the still is on stage in both modes", texture.background === "on" && plate.background === "on", `${texture.background} / ${plate.background}`);
    const d = await compare(lab, texture.png, plate.png);
    check("as the main picture the still carries the frame: clearly brighter than as a texture", d.b > d.a + 12 && d.diff > 8, `mean luma ${d.a.toFixed(1)} → ${d.b.toFixed(1)}, difference ${d.diff.toFixed(1)}`);
    const o = await compare(lab, plate.png, own.png);
    check("the stored choice is what the stage shows without an override", o.diff < Math.max(2.5, d.diff / 4), `difference ${o.diff.toFixed(2)}`);
    const n = await compare(lab, none.png, plate.png);
    check("the lift is the still: with the stills hidden the frame is the scene alone", n.b > n.a + 10, `mean luma ${n.a.toFixed(1)} (no still) against ${n.b.toFixed(1)}`);
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true });
      fs.writeFileSync(path.join(SHOTS, "plate-02-texture.png"), texture.png);
      fs.writeFileSync(path.join(SHOTS, "plate-03-plate.png"), plate.png);
    }
    await lab.close();

    // --- 6. back to a texture: the stored value goes
    await page.bringToFront();
    await role.getByRole("radio", { name: "底紋" }).click();
    await page.waitForFunction(() => document.querySelector("[data-backdrop-role]")?.getAttribute("data-backdrop-role") === "texture", null, { timeout: WAIT });
    check("choosing 底紋 again removes the stored value", (await stored(id)) === undefined);
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("[data-backdrop-role]").waitFor({ timeout: WAIT });
    check("a reload keeps the choice", (await page.locator("[data-backdrop-role]").getAttribute("data-backdrop-role")) === "texture");

    // --- 7. a phone-width page
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pp = await phone.newPage();
    watch(pp, "phone");
    await pp.goto(`${BASE}/p/${id}/process`, { waitUntil: "networkidle" });
    await pp.locator("[data-backdrop-role]").waitFor({ timeout: WAIT });
    await pp.locator("[data-backdrop-role]").scrollIntoViewIfNeeded();
    await shot(pp, "plate-04-phone");
    const overflow = await pp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check("the page does not scroll sideways at 390 px", overflow <= 1, `${overflow}px`);

    check("no page errors", problems.length === 0, problems.slice(0, 4).join(" | "));
  } catch (e) {
    check("the run completed", false, e && e.stack ? e.stack.split("\n").slice(0, 3).join(" ") : String(e));
  } finally {
    await browser.close();
    await stub.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
