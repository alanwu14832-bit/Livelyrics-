// End-to-end check of 畫面後製 (round 35, the finish pass) in a real browser against a running server.
//
//   NEXT_DIST_DIR=.next-finish npm run build
//   LRCLIB_STUB_PORT=3497 node scripts/lrclib-stub.cjs &
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-finish LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3497/lrclib/api NEXT_DIST_DIR=.next-finish npx next start -p 3396
//   BASE=http://localhost:3396 SHOTS=/tmp/shots node scripts/e2e-finish.cjs
//
// Checks: the stage says the finish is drawn; it changes the frame well beyond the frame-to-frame
// noise, by a restrained amount; black stays black; an evenly lit frame (the flat-grey legibility
// probe as the song's program) is not lifted; 「畫面後製」 in the console's output settings stores
// output.finish = false, the stage follows, and turning it back on removes the stored value.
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
const SHOTS = process.env.SHOTS || "";
const REPO = path.resolve(__dirname, "..");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
const WAIT = 180_000;
/** Scene forms of the offline composer with lit shapes on a dark ground, at a chorus. */
const FORMS = ["orbits", "beams", "skyline"];
/** A scene program that draws flat mid-grey (the legibility probe's picture, scripts/legibility.cjs). */
const PROBE_PROGRAM = "vec3 scene(vec2 fc) {\n  return vec3(0.5);\n}\n";

const results = [];
const problems = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function api(method, url, body) {
  const res = await fetch(BASE + url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.json();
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

const finishFlag = (page) => page.evaluate(() => document.querySelector("[data-stage-finish]")?.getAttribute("data-stage-finish") ?? null);

/** A still frame of the stage lab (no lyrics, frozen clock) and the stage's finish flag. */
async function labFrame(page, query, name) {
  await page.goto(`${BASE}/stage-lab?chrome=0&play=0&aq=0&lyrics=0&${query}`, { waitUntil: "load", timeout: WAIT });
  await page.waitForFunction(
    () => {
      const b = document.querySelector("[data-stage-backend]");
      const f = document.querySelector("[data-stage-finish]")?.getAttribute("data-stage-finish");
      return b && b.getAttribute("data-stage-backend") && b.getAttribute("data-scene-program") !== "pending" && f && f !== "pending";
    },
    null,
    { timeout: WAIT },
  );
  // the fade to 全黑 runs in stage frames: on a busy machine without a GPU it takes longer than its 0.4 s
  await page.waitForTimeout(/blackout=1/.test(query) ? 8000 : 3000);
  const png = await page.screenshot();
  if (SHOTS && name) {
    fs.mkdirSync(SHOTS, { recursive: true });
    fs.writeFileSync(path.join(SHOTS, `${name}.png`), png);
  }
  return { png, flag: await finishFlag(page) };
}

/** Mean luma (0..255) of two frames, their mean absolute difference per channel, and how many pixels got darker / lighter by more than 3 levels. */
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
      let lighter = 0;
      let darker = 0;
      const n = p.length / 4;
      for (let i = 0; i < p.length; i += 4) {
        diff += Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]);
        const a1 = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
        const b1 = 0.2126 * q[i] + 0.7152 * q[i + 1] + 0.0722 * q[i + 2];
        la += a1;
        lb += b1;
        if (b1 > a1 + 3) lighter++;
        if (b1 < a1 - 3) darker++;
      }
      return { diff: diff / (n * 3), a: la / n, b: lb / n, lighter: lighter / n, darker: darker / n };
    },
    [a.toString("base64"), b.toString("base64")],
  );
}

(async () => {
  const browser = await chromium.launch({ args: ARGS });
  try {
    const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    watch(page, "lab");

    // --- 1. the finish is drawn, changes the frame, and stays restrained
    for (const form of FORMS) {
      const q = `program=composer:${form}&t=34`;
      const off = await labFrame(page, `${q}&finish=0`, `${form}-before`);
      const on = await labFrame(page, `${q}&finish=1`, `${form}-after`);
      const again = await labFrame(page, `${q}&finish=1`, "");
      check(`${form}: the stage reports the finish (on / off)`, on.flag === "on" && off.flag === "off", `${on.flag} / ${off.flag}`);
      const d = await compare(page, off.png, on.png);
      const same = await compare(page, on.png, again.png);
      check(`${form}: the finish changes the frame, well beyond the frame-to-frame noise`, d.diff > Math.max(0.8, 2 * same.diff), `mean difference ${d.diff.toFixed(2)} levels, noise ${same.diff.toFixed(2)}`);
      check(`${form}: the change is restrained`, d.diff < 25, `mean difference ${d.diff.toFixed(2)} levels`);
      check(`${form}: light spills into the dark and the low tones deepen`, d.lighter > 0.002 && d.darker > 0.002, `${(d.lighter * 100).toFixed(1)}% lighter, ${(d.darker * 100).toFixed(1)}% darker`);
      check(`${form}: the frame's overall brightness moves by less than a quarter`, Math.abs(d.b - d.a) <= d.a * 0.25 + 1, `mean luma ${d.a.toFixed(1)} → ${d.b.toFixed(1)}`);
    }

    // --- 2. black stays black
    const dark = await labFrame(page, "program=composer:orbits&t=34&blackout=1&finish=1", "blackout");
    const darkOff = await labFrame(page, "program=composer:orbits&t=34&blackout=1&finish=0", "");
    const black = await compare(page, darkOff.png, dark.png);
    // the frame carries a ±1 level dither, so two loads differ by noise: what must hold is that the finish adds no light
    check("全黑 stays black under the finish", black.b < 2 && black.b <= black.a + 0.5, `mean luma ${black.a.toFixed(2)} without, ${black.b.toFixed(2)} with`);

    // --- 3. the console's switch
    const id = await makeSong("後製之歌");
    const made = await api("GET", `/api/projects/${id}`);
    check("a new song has the finish on (nothing stored)", made.output?.finish === undefined, JSON.stringify(made.output?.finish));

    // an evenly lit frame gains nothing: the song's program swapped for the flat-grey legibility probe (without its 立體主角)
    const plan = made.plan;
    const probe = { ...(plan.sceneProgram ?? { version: 1, engine: "manual", concept: "", sections: [], enabled: true }), source: PROBE_PROGRAM, title: "灰階探針", sculpture: null };
    await api("PATCH", `/api/projects/${id}`, { plan: { ...plan, sceneProgram: probe } });
    try {
      const flatOff = await labFrame(page, `project=${id}&program=plan&t=34&finish=0`, "flat-before");
      const flatOn = await labFrame(page, `project=${id}&program=plan&t=34&finish=1`, "flat-after");
      const flat = await compare(page, flatOff.png, flatOn.png);
      check("the flat-grey probe is a lit frame", flat.a > 40, `mean luma ${flat.a.toFixed(1)}`);
      check("an evenly lit frame is not lifted by the finish", flat.b <= flat.a + 1 && flat.lighter < 0.01, `mean luma ${flat.a.toFixed(1)} → ${flat.b.toFixed(1)}, ${(flat.lighter * 100).toFixed(2)}% lighter`);
    } finally {
      await api("PATCH", `/api/projects/${id}`, { plan });
    }

    const consoleContext = await browser.newContext({ viewport: { width: 1600, height: 900 } });
    consoleContext.setDefaultNavigationTimeout(90000);
    const cp = await consoleContext.newPage();
    watch(cp, "console");
    await cp.goto(`${BASE}/p/${id}`, { waitUntil: "networkidle" });
    await cp.waitForSelector('section[aria-label="時間軸"] canvas', { timeout: 60000 });
    await cp.getByRole("tab", { name: "控制" }).click();
    const sw = cp.locator("[data-output-finish]");
    await sw.waitFor({ timeout: WAIT });
    check("輸出設定 shows 畫面後製, on", (await sw.getAttribute("aria-checked")) === "true" && (await cp.getByText("畫面後製", { exact: true }).count()) === 1);
    await cp.waitForFunction(() => document.querySelector("[data-stage-finish]")?.getAttribute("data-stage-finish") === "on", null, { timeout: WAIT });
    check("the console's preview draws the finish", (await finishFlag(cp)) === "on");

    await sw.scrollIntoViewIfNeeded();
    await sw.click();
    await cp.waitForFunction(() => document.querySelector("[data-output-finish]")?.getAttribute("aria-checked") === "false", null, { timeout: WAIT });
    let stored;
    for (let i = 0; i < 40; i++) {
      stored = (await api("GET", `/api/projects/${id}`)).output?.finish;
      if (stored === false) break;
      await cp.waitForTimeout(250);
    }
    check("turning it off stores output.finish = false", stored === false, JSON.stringify(stored));
    await cp.waitForFunction(() => document.querySelector("[data-stage-finish]")?.getAttribute("data-stage-finish") === "off", null, { timeout: WAIT }).catch(() => {});
    check("the preview follows: the finish is off", (await finishFlag(cp)) === "off", String(await finishFlag(cp)));
    if (SHOTS) await cp.screenshot({ path: path.join(SHOTS, "console-finish-off.jpg"), type: "jpeg", quality: 88 });

    // a reload keeps the choice
    await cp.reload({ waitUntil: "networkidle" });
    await cp.getByRole("tab", { name: "控制" }).click();
    await cp.locator("[data-output-finish]").waitFor({ timeout: WAIT });
    check("the choice survives a reload", (await cp.locator("[data-output-finish]").getAttribute("aria-checked")) === "false");

    await cp.locator("[data-output-finish]").scrollIntoViewIfNeeded();
    await cp.locator("[data-output-finish]").click();
    for (let i = 0; i < 40; i++) {
      stored = (await api("GET", `/api/projects/${id}`)).output?.finish;
      if (stored !== false) break;
      await cp.waitForTimeout(250);
    }
    check("turning it back on removes the stored value", stored === undefined, JSON.stringify(stored));
    await cp.waitForFunction(() => document.querySelector("[data-stage-finish]")?.getAttribute("data-stage-finish") === "on", null, { timeout: WAIT }).catch(() => {});
    check("the preview draws the finish again", (await finishFlag(cp)) === "on", String(await finishFlag(cp)));

    // --- 4. a phone-width console still fits
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const pp = await phone.newPage();
    watch(pp, "phone");
    await pp.goto(`${BASE}/p/${id}`, { waitUntil: "networkidle" });
    await pp.waitForTimeout(1500);
    const overflow = await pp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check("the console does not scroll sideways at 390 px", overflow <= 1, `${overflow}px`);

    check("no page errors", problems.length === 0, problems.slice(0, 4).join(" | "));
  } catch (e) {
    check("the run completed", false, e && e.stack ? e.stack.split("\n").slice(0, 3).join(" ") : String(e));
  } finally {
    await browser.close();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
