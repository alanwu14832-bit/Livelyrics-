// End-to-end check of 整批換風格 (round 44) in a real browser, against a production server. No Claude, no
// other service: a run only calls this server.
//
//   NEXT_DIST_DIR=.next-look npm run build
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-look LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   NEXT_DIST_DIR=.next-look npx next start -p 3403
//   BASE=http://localhost:3403 SHOTS=/tmp/shots node scripts/e2e-look-switch.cjs
//
// (a fresh data folder: it counts the library's songs)
//
// Checks: a library of old songs goes over to 音樂祭看板 with one press, song by song, each card at once; a stored
// poster comes back as it was, the others differ from the songs beside them; designs, dates and the order stay;
// a window that has a song open follows; every changed card gets a real still; 復原 brings the looks and the
// very pictures back; 停止, a refused song, a lost connection and 繼續; the list is not read again in between;
// a band's page changes its own songs only; the sheet by keyboard and on a 390 px screen.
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

const BASE = process.env.BASE || "http://localhost:3403";
const SHOTS = process.env.SHOTS || "";
const REPO = path.resolve(__dirname, "..");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
const WAIT = 120_000;
const STYLE = { print: "網點海報", billboard: "滿版大字", labels: "標籤貼紙", collage: "撕紙拼貼", matrix: "點陣燈牌", showtime: "街頭招牌", wave: "波浪字", concrete: "水泥直排", monolith: "一字頂天" };

const results = [];
const problems = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}
const shot = async (page, name) => {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

async function api(method, url, body) {
  const go = (left) =>
    fetch(BASE + url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined }).catch((e) =>
      left ? new Promise((r) => setTimeout(r, 500)).then(() => go(left - 1)) : Promise.reject(e),
    );
  const res = await go(8);
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
  return res.json();
}

async function upload(title) {
  const form = new FormData();
  form.set("audio", new Blob([fs.readFileSync(path.join(REPO, "fixtures/demo-song.wav"))], { type: "audio/wav" }), "demo-song.wav");
  form.set("meta", JSON.stringify({ title, artist: "浮島樂團", duration: 73 }));
  form.set("analysis", "null");
  const created = await fetch(`${BASE}/api/projects`, { method: "POST", body: form });
  if (!created.ok) throw new Error(`create: ${created.status} ${await created.text()}`);
  return (await created.json()).id;
}

/** A designed song from before there were posters (`poster` null), or with a stored one. */
async function makeSong(title, { poster = null, bandId } = {}) {
  const id = await upload(title);
  const run = await fetch(`${BASE}/api/projects/${id}/process`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lyricsText: fs.readFileSync(path.join(REPO, "fixtures/demo-lyrics.lrc"), "utf8"), free: true }),
  });
  const text = await run.text();
  if (!/"type":"done"/.test(text)) throw new Error(`process did not finish: ${text.slice(-300)}`);
  const { plan } = await project(id);
  await api("PATCH", `/api/projects/${id}`, { plan: { ...plan, poster }, ...(bandId ? { bandId } : {}) });
  return id;
}

const project = (id) => api("GET", `/api/projects/${id}`);
const library = () => api("GET", "/api/projects");
const lookOf = (p) => (p.look?.poster ? "poster" : "cinema");
const designOf = (p) => JSON.stringify({ ...p.plan, poster: null });

function watch(page, label) {
  page.on("pageerror", (e) => problems.push(`[${label}] pageerror: ${e.message}`));
  page.on("console", (m) => {
    // software GL chatter, and the refusals this test makes itself
    if (m.type() === "error" && !/GL Driver Message|READ-usage buffer|too many errors|WebGL|Failed to load resource/i.test(m.text())) problems.push(`[${label}] console: ${m.text().slice(0, 200)}`);
  });
}

const sheet = (page) => page.getByTestId("look-switch");
const main = (page) => page.getByTestId("look-switch-run");
const phase = (page, want) => page.waitForFunction((w) => document.querySelector("[data-testid=look-switch]")?.getAttribute("data-phase") === w, want, { timeout: WAIT });
const report = async (page) => (await page.getByTestId("look-switch-report").textContent()).trim();
const openSheet = async (page) => {
  await page.getByTestId("look-switch-open").click();
  await sheet(page).waitFor();
  // (it comes in on a spring)
  await page.waitForTimeout(500);
};
/** Where the keyboard is: the control's test id, or 「BODY」 when it was left behind. */
const focusOn = (page) => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName);
/** The cards' titles and pictures, in the order they stand. */
const cards = (page) =>
  page.evaluate(() => [...document.querySelectorAll("section[aria-labelledby=library-title] article, section[aria-labelledby=songs-title] article")].map((a) => ({ title: a.querySelector("h3")?.textContent ?? "", src: a.querySelector("img")?.getAttribute("src") ?? "" })));
/** Every designed card shows a real still (a JPEG with the words), not the server's rough frame. They are made one after the other: each has WAIT. */
const settled = async (page, n) => {
  const there = async () => (await cards(page)).filter((c) => c.src.startsWith("data:image/jpeg")).length;
  for (let have = await there(); have !== n; have = await there()) {
    const other = (k) => [...document.querySelectorAll("article img")].filter((i) => i.getAttribute("src")?.startsWith("data:image/jpeg")).length !== k;
    if (!(await page.waitForFunction(other, have, { timeout: WAIT }).then(() => true, () => false))) break;
  }
  return cards(page);
};

(async () => {
  const browser = await chromium.launch({ args: ARGS });
  try {
    const band = (await api("POST", "/api/bands", { name: "浮島樂團" })).id;
    const kept = { on: false, style: "wave", inks: "teal", subject: "none", glyph: "雨", vary: 5 };
    const worn = { on: true, style: "print", inks: "ember", subject: "umbrella", glyph: "", vary: 0 };
    const ids = [];
    for (const [title, over] of [["夜雨未眠", { bandId: band }], ["海邊的信", {}], ["鐵皮屋頂", { poster: kept }], ["紅綠燈", { poster: worn }], ["不要叫我寶貝", {}], ["月台", { bandId: band }], ["十七號公路", {}]]) ids.push(await makeSong(title, over));
    await upload("還沒設計的歌");
    const [night, , stored, already] = ids;
    const before = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await project(id)])));
    const order = (await library()).map((p) => p.id);
    const state = async () => Object.fromEntries((await library()).filter((p) => p.hasPlan).map((p) => [p.id, lookOf(p)]));
    const first = await state();

    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    context.setDefaultNavigationTimeout(90_000);
    const page = await context.newPage();
    watch(page, "library");
    let lists = 0;
    page.on("request", (r) => {
      if (r.method() === "GET" && new URL(r.url()).pathname === "/api/projects") lists += 1;
    });
    await page.goto(BASE, { waitUntil: "networkidle" });
    const old = await settled(page, ids.length);
    check("the library shows every song, each with its still", old.length === 8 && old.filter((c) => c.src.startsWith("data:image/jpeg")).length === 7, old.map((c) => `${c.title} ${c.src.slice(5, 15)}`).join(", "));
    await shot(page, "1-library");

    // another window of the same browser has one of the songs open
    const other = await context.newPage();
    watch(other, "overview");
    await other.goto(`${BASE}/p/${night}/process`, { waitUntil: "networkidle" });
    await other.getByTestId("poster-panel").waitFor({ timeout: WAIT });
    await page.bringToFront();

    // --- all of them ---------------------------------------------------------
    await openSheet(page);
    const said = await sheet(page).textContent();
    check("the sheet counts what is there and what will change", said.includes("作品庫有 7 首設計好的歌：1 首是看板，6 首是電影感。") && (await main(page).textContent()) === "全部換成看板（6 首）", said.slice(0, 60));
    check("it says beforehand that it can be taken back, that it is free, and what a running show would see", ["換完可以復原", "也不花錢", "這個瀏覽器開著的控制台和投影會馬上跟著換", "正在演出時先不要按"].every((s) => said.includes(s)));
    await shot(page, "2-sheet");
    await page.evaluate(() => {
      window.__seen = [];
      const look = () => {
        const at = document.querySelector("[data-testid=look-switch] [role=progressbar]")?.parentElement?.textContent;
        if (at && window.__seen.at(-1) !== at) window.__seen.push(at);
      };
      new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    lists = 0;
    let slow = 400;
    await page.route("**/api/projects/*/poster", async (route) => {
      await new Promise((r) => setTimeout(r, slow));
      await route.continue();
    });
    await main(page).click();
    await phase(page, "running");
    await page.waitForFunction(() => window.__seen.length >= 3, null, { timeout: WAIT });
    await shot(page, "3-running");
    // coming back to the window reads the list again: not while the songs are changing
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await phase(page, "done");
    const seen = await page.evaluate(() => window.__seen);
    check("it goes song by song, in the library's order", seen.length === 6 && seen.every((s, i) => s.startsWith(`第 ${i + 1} 首，共 6 首：〈`)) && seen[0].includes("十七號公路") && seen[5].includes("夜雨未眠"), seen.join(" "));
    check("and says so", (await report(page)) === "6 首歌都換成看板了。", await report(page));
    await page.waitForTimeout(300);
    check("the list is read once, when it is through", lists === 1, `${lists}`);
    await shot(page, "4-done");
    await main(page).click();
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));

    const now = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await project(id)])));
    const wall = (await library()).filter((p) => p.hasPlan);
    check("every designed song wears a poster", wall.every((p) => lookOf(p) === "poster"), wall.map((p) => `${p.look?.poster}/${p.look?.inks}`).join(" "));
    check("the designs are untouched, the dates and the order too", ids.every((id) => designOf(now[id]) === designOf(before[id]) && now[id].updatedAt === before[id].updatedAt) && (await library()).map((p) => p.id).join() === order.join());
    check("a stored poster came back as it was; one that was on was left alone", JSON.stringify(now[stored].plan.poster) === JSON.stringify({ ...kept, on: true }) && JSON.stringify(now[already].plan.poster) === JSON.stringify(worn));
    const pairs = wall.slice(1).map((p, i) => [wall[i], p]).filter((two) => two.some((p) => p.id !== stored && p.id !== already));
    check("songs beside each other differ in style and in inks", pairs.every(([a, b]) => a.look.poster !== b.look.poster && a.look.inks !== b.look.inks));
    // (its renderer may be busy with a still when the news arrives)
    const follows = await other.waitForFunction(() => document.querySelector("[data-testid=poster-panel]")?.getAttribute("data-look") === "poster", null, { timeout: 30_000 }).then(() => true, () => false);
    check("a window that has a song open follows", follows);
    await other.close();
    const fresh = await settled(page, ids.length);
    const changed = fresh.filter((c, i) => c.src !== old[i].src).map((c) => c.title);
    check("every changed card gets a real still", fresh.filter((c) => c.src.startsWith("data:image/jpeg")).length === 7 && changed.length === 6 && !changed.includes("紅綠燈"), changed.join("、"));
    check("the cards stand where they stood", fresh.map((c) => c.title).join() === old.map((c) => c.title).join());
    await shot(page, "5-posters");

    // --- and back --------------------------------------------------------------
    await openSheet(page);
    check("everything is 看板 now: the way back is offered", (await main(page).textContent()) === "全部換成電影感（7 首）" && (await sheet(page).textContent()).includes("上次把 6 首換成看板"));
    await shot(page, "6-again");
    // (by keyboard, from a sheet whose main button is off)
    await sheet(page).getByRole("radio", { name: "音樂祭看板" }).click();
    const off = await main(page).isDisabled();
    await sheet(page).getByRole("button", { name: "復原" }).focus();
    await page.keyboard.press("Enter");
    await phase(page, "running");
    const during = await focusOn(page);
    await phase(page, "done");
    check("the keyboard stays in the sheet when 復原 goes away with its row", off && during === "look-switch-run" && (await focusOn(page)) === "look-switch-run", `${off} ${during} ${await focusOn(page)}`);
    check("復原 takes back what changed, and nothing else", (await report(page)) === "6 首歌都換回原本的畫面了。" && JSON.stringify(await state()) === JSON.stringify(first), await report(page));
    await main(page).click();
    await page.waitForTimeout(300);
    const back = await cards(page);
    check("with the very pictures the cards had", back.every((c, i) => c.src === old[i].src), back.filter((c, i) => c.src !== old[i].src).map((c) => c.title).join("、"));

    // --- stopped, refused, offline ----------------------------------------------
    slow = 600;
    await openSheet(page);
    await main(page).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=look-switch]")?.textContent?.includes("第 2 首"), null, { timeout: WAIT });
    await page.getByRole("button", { name: "停止", exact: true }).click();
    check("停止 waits for the song it is at; the sheet stays meanwhile", (await page.getByRole("button", { name: "換完這首就停" }).count()) === 1);
    await phase(page, "done");
    const half = Object.values(await state()).filter((l) => l === "poster").length;
    const tiles = () => page.evaluate(() => [...document.querySelectorAll("[data-testid=look-switch-songs] li")].map((li) => li.hasAttribute("data-there")));
    check("two songs changed, four did not", (await report(page)) === "換了 2 首，還有 4 首沒有換。" && half === 3, `${await report(page)} ${half}`);
    check("the small pictures say which", JSON.stringify(await tiles()) === JSON.stringify([true, true, false, false, false, false]), JSON.stringify(await tiles()));
    await shot(page, "7-stopped");

    slow = 50;
    let refusals = 0;
    await page.route(`**/api/projects/${stored}/poster`, (route) => (refusals++ ? route.fallback() : route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: "這首歌正在處理中，完成後再換畫面風格。" }) })));
    await sheet(page).getByRole("button", { name: "繼續換剩下的 4 首" }).click();
    await page.waitForFunction(() => /還有 1 首/.test(document.querySelector("[data-testid=look-switch-report]")?.textContent ?? ""), null, { timeout: WAIT });
    check("繼續 does the rest; a refused song is named with its reason", (await report(page)) === "換了 5 首，還有 1 首沒有換。" && (await sheet(page).textContent()).includes("〈鐵皮屋頂〉：這首歌正在處理中，完成後再換畫面風格。"));
    await shot(page, "8-refused");
    await sheet(page).getByRole("button", { name: "繼續換剩下的 1 首" }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=look-switch-report]")?.textContent === "6 首歌都換成看板了。", null, { timeout: WAIT });
    await page.getByRole("button", { name: "復原" }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=look-switch-report]")?.textContent?.includes("換回原本"), null, { timeout: WAIT });
    check("復原 covers all three goes", (await report(page)) === "6 首歌都換回原本的畫面了。" && JSON.stringify(await state()) === JSON.stringify(first), await report(page));
    await main(page).click();

    await page.unroute("**/api/projects/*/poster");
    await page.unroute(`**/api/projects/${stored}/poster`);
    await openSheet(page);
    await context.setOffline(true);
    await main(page).click();
    await phase(page, "done");
    check("without a connection it gives up and says why", (await report(page)) === "一首歌都沒有換。連續 3 首歌都沒有成功，先停下來。" && (await sheet(page).textContent()).includes("無法連線到伺服器"), await report(page));
    await shot(page, "9-offline");
    const unread = lists;
    await context.setOffline(false);
    for (let i = 0; i < 50 && lists === unread; i++) await page.waitForTimeout(100);
    check("the list is read again as soon as the connection is back, without a click", lists > unread, `${unread} → ${lists}`);
    await main(page).click();

    // Esc is 停止 too; a browser closes a dialog on the second one, whatever the page says
    await page.route("**/api/projects/*/poster", async (route) => {
      await new Promise((r) => setTimeout(r, 500));
      await route.continue();
    });
    await openSheet(page);
    await main(page).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=look-switch]")?.textContent?.includes("第 2 首"), null, { timeout: WAIT });
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
    const few = Object.values(await state()).filter((l) => l === "poster").length;
    check("Esc stops it as well, the second one at the latest", few === 3, `${few}`);
    if (await page.evaluate(() => !!document.querySelector("dialog[open]"))) await main(page).click();
    await page.unroute("**/api/projects/*/poster");
    // tomorrow, on the same computer: the way back is still there
    await page.reload({ waitUntil: "networkidle" });
    await openSheet(page);
    check("the way back survives a reload", (await sheet(page).textContent()).includes("上次把 2 首換成看板"));
    await sheet(page).getByRole("button", { name: "復原" }).click();
    await phase(page, "done");
    check("…and works", (await report(page)) === "2 首歌都換回原本的畫面了。" && JSON.stringify(await state()) === JSON.stringify(first), await report(page));
    await main(page).click();

    // …and reloaded in the middle of a run: what had changed by then, with the song whose answer was still out
    await page.route("**/api/projects/*/poster", async (route) => {
      const response = await route.fetch();
      await new Promise((r) => setTimeout(r, 700));
      await route.fulfill({ response }).catch(() => {});
    });
    await openSheet(page);
    await main(page).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=look-switch]")?.textContent?.includes("第 3 首"), null, { timeout: WAIT });
    await page.waitForTimeout(400);
    await page.reload({ waitUntil: "networkidle" });
    await page.unroute("**/api/projects/*/poster");
    await openSheet(page);
    const cut = Object.values(await state()).filter((l) => l === "poster").length;
    check("a reload in the middle of a run loses nothing of its way back", cut === 4 && (await sheet(page).textContent()).includes("上次把 3 首換成看板"), `${cut} ${(await sheet(page).textContent()).match(/上次把[^復]*/)?.[0]}`);
    // (somebody stands on 停止, and the run is through)
    await page.route("**/api/projects/*/poster", async (route) => {
      await new Promise((r) => setTimeout(r, 300));
      await route.continue();
    });
    await sheet(page).getByRole("button", { name: "復原" }).click();
    await page.getByTestId("look-switch-stop").focus();
    const stood = await focusOn(page);
    await phase(page, "done");
    check("the keyboard goes to the sheet's button when 停止 goes away", stood === "look-switch-stop" && (await focusOn(page)) === "look-switch-run", `${stood} ${await focusOn(page)}`);
    check("…and 復原 brings back exactly those", (await report(page)) === "3 首歌都換回原本的畫面了。" && JSON.stringify(await state()) === JSON.stringify(first), await report(page));
    await page.unroute("**/api/projects/*/poster");
    await main(page).click();

    // (the console names the poster's style, and the ones its lines are set in)
    // --- a band's own songs, by keyboard; one of them is on a console ----------
    const desk = await context.newPage();
    watch(desk, "console");
    await desk.goto(`${BASE}/p/${night}`, { waitUntil: "load" });
    await desk.waitForFunction(() => document.body.textContent.includes("夜雨未眠"), null, { timeout: WAIT });
    const named = () => desk.evaluate((all) => all.filter((s) => document.body.textContent.includes(s)), Object.values(STYLE));
    const deskBefore = await named();
    await page.bringToFront();
    await page.goto(`${BASE}/b/${band}`, { waitUntil: "networkidle" });
    const opener = page.getByTestId("look-switch-open");
    await opener.focus();
    await page.keyboard.press("Enter");
    await sheet(page).waitFor();
    check("a band's page counts its own songs", (await sheet(page).textContent()).includes("這個樂團有 2 首設計好的歌：0 首是看板，2 首是電影感。"));
    await main(page).focus();
    await page.keyboard.press("Enter");
    await phase(page, "done");
    const mine = await state();
    check("…and changes only those", Object.entries(mine).every(([id, l]) => l === (id === night || id === ids[5] ? "poster" : first[id])), JSON.stringify(mine));
    const look = STYLE[(await project(night)).plan.poster.style];
    await desk.waitForFunction((s) => document.body.textContent.includes(s), look, { timeout: 20_000 }).catch(() => {});
    check("an open console follows at once", deskBefore.length === 0 && (await named()).includes(look), `${deskBefore.join()} → ${(await named()).join()} (${look})`);
    await desk.close();
    check("the focus stays on the sheet's button, and goes back to where it came from", (await page.evaluate(() => document.activeElement?.getAttribute("data-testid"))) === "look-switch-run");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => !document.querySelector("dialog[open]"));
    check("…when it closes", await opener.evaluate((el) => el === document.activeElement));
    await page.waitForTimeout(400);
    await shot(page, "10-band");
    // a song is looked at in between: the way back is still there
    await page.getByRole("link", { name: /月台/ }).first().click();
    await page.waitForURL(/\/p\//);
    await page.goBack();
    await openSheet(page);
    check("…and after a look at a song, 復原 is still offered", (await sheet(page).textContent()).includes("上次把 2 首換成看板"));
    await sheet(page).getByRole("button", { name: "復原" }).click();
    await phase(page, "done");
    check("…for this band's songs", JSON.stringify(await state()) === JSON.stringify(first));
    await main(page).click();

    // --- a poster that is picked by hand while the sheet stands open is left on the wall ----
    await page.goto(BASE, { waitUntil: "networkidle" });
    await openSheet(page);
    await main(page).click();
    await phase(page, "done");
    const own = { ...(await project(stored)).plan.poster, vary: 77 };
    await api("PATCH", `/api/projects/${stored}`, { poster: own });
    await page.getByRole("button", { name: "復原" }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=look-switch-report]")?.textContent?.includes("換回原本"), null, { timeout: WAIT });
    const spared = await project(stored);
    check("a poster picked by hand meanwhile stays, and the sheet names it", (await report(page)) === "5 首歌都換回原本的畫面了。" && (await sheet(page).textContent()).includes("〈鐵皮屋頂〉：之後又挑過看板，留著沒有動。") && JSON.stringify(spared.plan.poster) === JSON.stringify(own), `${await report(page)} ${JSON.stringify(spared.plan.poster)}`);
    await shot(page, "10b-spared");
    await main(page).click();

    // --- a phone ------------------------------------------------------------------
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const small = await phone.newPage();
    watch(small, "phone");
    await small.goto(BASE, { waitUntil: "networkidle" });
    await small.getByTestId("look-switch-open").scrollIntoViewIfNeeded();
    const wide = () => small.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    const low = (l) => l.evaluate((el) => el.getBoundingClientRect().height);
    check("the header fits a 390 px screen", (await wide()) <= 0 && (await low(small.getByTestId("look-switch-open"))) >= 44, `${await wide()} px over, ${await low(small.getByTestId("look-switch-open"))} px high`);
    await shot(small, "11-phone");
    await openSheet(small);
    const box = await main(small).boundingBox();
    check("so does the sheet, its button within reach", (await wide()) <= 0 && box.height >= 44 && box.y + box.height <= 844 && box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
    await shot(small, "12-phone-sheet");
    await phone.close();
    await context.close();
  } catch (e) {
    check("the run finished", false, e.stack || String(e));
  } finally {
    await browser.close();
  }
  check("no page errors", problems.length === 0, [...new Set(problems)].slice(0, 6).join(" | "));
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
