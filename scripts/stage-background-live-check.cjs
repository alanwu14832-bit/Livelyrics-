// AI 背景圖 on the live stage: the real StageEngine (MediaSources, the type and lyric layers, the
// StageRenderer) bundled with the esbuild already in node_modules and run in headless Chromium
// (SwiftShader), with a designed song (the offline designer's city pop audit song) and generated
// stills served by Playwright from this repo's image stub. The engine's requests to the renderer are
// recorded frame by frame, and the stage's list is changed the way the console does it (a new
// project object). Checks:
//   - the still on screen switched off (用在舞台) while another remains: it dips out over several
//     frames (never gone in one frame), its pixels stay loaded until it is out, then the other one
//     comes up and the switched-off one is unloaded;
//   - the still on screen deleted while another remains: the same;
//   - the last still deleted: it dips out to nothing, then nothing is held;
//   - 閃爍限制 turned off (red protection on, so the measured pass still runs): it dips out, then it
//     is unloaded;
//   - LED safe mode turned off: by design the still goes in the same frame as the safety pass (the
//     renderer draws a still only through that pass).
// No server, no network, no paid image.
//
// Usage: node scripts/stage-background-live-check.cjs      Exit code 1 when any check fails.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { stillFor } = require("./image-stub.cjs");

const REPO = path.resolve(__dirname, "..");
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
const ORIGIN = "http://stage.test";
const PROJECT_ID = "livecheck0001";
const A = "aaaaaaaaaaa1";
const B = "bbbbbbbbbbb2";

function loadPlaywright() {
  for (const id of ["playwright", "/opt/node22/lib/node_modules/playwright"]) {
    try {
      return require(id);
    } catch {
      /* try the next location */
    }
  }
  throw new Error("找不到 Playwright：請先執行 npm i --no-save playwright 與 npx playwright install chromium");
}

const esbuild = require(path.join(REPO, "node_modules/esbuild"));
/** next's CSS modules: class names only (the lyric layer's look does not matter here) */
const cssModules = {
  name: "css-modules",
  setup(b) {
    b.onResolve({ filter: /\.module\.css$/ }, (a) => ({ path: a.path, namespace: "cssmod" }));
    b.onLoad({ filter: /.*/, namespace: "cssmod" }, () => ({ contents: "export default new Proxy({}, { get: (_, k) => String(k) });", loader: "js" }));
  },
};

/** The designed song, from the offline designer (run in Node). */
async function designedSong() {
  const entry = String.raw`
import { offlineDesign } from "@/lib/server/designer/offline";
import { auditInput, auditSong } from "@/lib/server/designer/testing/audit-songs";
const input = auditInput(auditSong("citypop"));
export const song = { meta: input.meta, analysis: input.analysis, lyrics: input.lyrics, plan: offlineDesign(input) };
`;
  const r = await esbuild.build({
    stdin: { contents: entry, resolveDir: REPO, loader: "ts", sourcefile: "live-song.ts" },
    bundle: true,
    write: false,
    format: "cjs",
    platform: "node",
    target: "node20",
    tsconfig: path.join(REPO, "tsconfig.json"),
    define: { __dirname: JSON.stringify(path.join(REPO, "src/lib/server/designer/testing")) },
    logLevel: "silent",
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "livelyrics-live-check-"));
  const file = path.join(dir, "song.cjs");
  try {
    fs.writeFileSync(file, r.outputFiles[0].text);
    return require(file).song;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The page side: the real engine, its render requests recorded. */
const PAGE = String.raw`
import { StageEngine } from "@/components/stage/StageEngine";
import { StageRenderer, type RenderRequest } from "@/lib/stage/gl/renderer";
import { DEFAULT_OVERRIDES, createStageStore, initialStageState } from "@/lib/stage/protocol";
import { DEFAULT_OUTPUT } from "@/lib/output";

type Rec = { at: number; key: string | null; amount: number; source: boolean; measured: boolean };
const rec: Rec[] = [];
const render = StageRenderer.prototype.render;
StageRenderer.prototype.render = function (this: StageRenderer, req: RenderRequest) {
  const b = req.background;
  rec.push({ at: performance.now(), key: b?.key ?? null, amount: b ? b.amount : 0, source: !!b?.source, measured: !!req.safety?.measure });
  return render.call(this, req);
};

let engine: StageEngine | null = null;
let root: HTMLElement | null = null;
(window as unknown as { __live: unknown }).__live = {
  defaultOutput: DEFAULT_OUTPUT,
  start(project: never, t: number) {
    engine?.destroy();
    root?.remove();
    root = document.createElement("div");
    Object.assign(root.style, { position: "relative", width: "640px", height: "360px", overflow: "hidden", background: "#000" });
    document.body.append(root);
    engine = new StageEngine(root);
    const id = (project as { id: string }).id;
    // a frozen frame in the first section: only the still's own fade moves
    engine.setStore(createStageStore({ ...initialStageState(id), mode: "track", t, playing: false, sectionIndex: 0, lineIndex: null, overrides: { ...DEFAULT_OVERRIDES, freeze: true } }));
    engine.setProject(project);
    rec.length = 0;
  },
  setProject(project: never) {
    const mark = rec.length;
    engine!.setProject(project);
    return mark;
  },
  rec: (from = 0) => rec.slice(from),
  count: () => rec.length,
  /** the still's decoded pixels are still held by the stage */
  loaded: (id: string) => (engine as unknown as { media: { entries: Map<string, unknown> } }).media.entries.has(id),
  flag: () => root?.dataset.stageBackground ?? "",
};
`;

async function bundlePage() {
  const r = await esbuild.build({
    stdin: { contents: PAGE, resolveDir: REPO, loader: "ts", sourcefile: "live-entry.ts" },
    bundle: true,
    write: false,
    format: "iife",
    target: "es2022",
    platform: "browser",
    tsconfig: path.join(REPO, "tsconfig.json"),
    plugins: [cssModules],
    logLevel: "silent",
  });
  return r.outputFiles[0].text;
}

const still = (id, extra = {}) => ({
  id,
  kind: "image",
  name: `AI 背景圖 ${id === A ? 1 : 2}`,
  mimeType: "image/png",
  file: `${id}.png`,
  width: 1376,
  height: 768,
  bytes: 1,
  createdAt: "2026-12-08T00:00:00.000Z",
  tags: ["AI 生成"],
  origin: "ai-background",
  ...extra,
});

(async () => {
  const [song, code] = await Promise.all([designedSong(), bundlePage()]);
  const sections = song.plan.sections ?? [];
  if (sections.length < 2) throw new Error(`the designed song has ${sections.length} section(s)`);
  const t = Math.min(sections[0].end - 0.2, sections[0].start + 1.5);
  const stills = { [A]: stillFor("16:9", "busy"), [B]: stillFor("16:9") };

  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ args: ARGS });
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.route(`${ORIGIN}/**`, (route) => {
    const url = new URL(route.request().url());
    const m = url.pathname.match(/\/assets\/([^/]+)$/);
    if (m && stills[m[1]]) return route.fulfill({ status: 200, contentType: "image/png", body: stills[m[1]], headers: { "access-control-allow-origin": "*" } });
    if (url.pathname === "/") return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><html><head><meta charset=utf-8></head><body style='margin:0;background:#000'></body></html>" });
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(`${ORIGIN}/`);
  await page.addScriptTag({ content: code });
  const output = await page.evaluate(() => window.__live.defaultOutput);

  const fails = [];
  const check = (ok, label, detail) => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
    if (!ok) fails.push(label);
  };
  const project = (assets, safety = {}) => ({
    id: PROJECT_ID,
    status: "ready",
    meta: song.meta,
    analysis: song.analysis,
    lyrics: song.lyrics,
    plan: song.plan,
    assets,
    output: { ...output, safety: { ...output.safety, ...safety } },
  });

  /** start with `assets`, wait until A shows at full opacity, apply the change, record ~2 s */
  async function scenario(name, startAssets, change) {
    await page.evaluate(([p, at]) => window.__live.start(p, at), [project(startAssets), t]);
    const settled = await page
      .waitForFunction((id) => {
        const r = window.__live.rec();
        return r.length > 3 && r.slice(-3).every((f) => f.key === id && f.amount >= 0.999 && f.source);
      }, A, { timeout: 180000, polling: 50 })
      .then(() => true, () => false);
    if (!settled) {
      check(false, `${name}: the still shows at full opacity before the change`, JSON.stringify((await page.evaluate(() => window.__live.rec())).slice(-3)));
      return null;
    }
    const mark = await page.evaluate((p) => window.__live.setProject(p), change);
    // the frames after the change (the dip is 0.25 s; the next still rises over as long again)
    await page.waitForTimeout(2500);
    const frames = await page.evaluate((m) => window.__live.rec(m), mark);
    const loadedAfter = await page.evaluate((id) => window.__live.loaded(id), A);
    return { frames, loadedAfter };
  }

  /** the frames that still draw A, from the first after the change */
  function fadeOut(frames) {
    const n = frames.findIndex((f) => f.key !== A);
    const withA = frames.slice(0, n < 0 ? frames.length : n);
    const gone = n < 0 ? null : frames[n];
    return { withA, gone, ms: gone && withA.length ? Math.round(gone.at - frames[0].at) : null };
  }
  const brief = (frames) => frames.slice(0, 14).map((f) => `${f.key === A ? "A" : f.key === B ? "B" : "-"}${f.amount.toFixed(2)}`).join(" ");

  function checkFade(name, res, next) {
    const { withA, gone, ms } = fadeOut(res.frames);
    const first = res.frames[0];
    check(!!first && first.key === A && first.amount > 0.5 && first.source, `${name}: the first frame after the change still draws it (amount > 0.5, pixels there)`, brief(res.frames));
    const partial = withA.filter((f) => f.amount > 0.001 && f.amount < 0.999);
    const steps = withA.map((f, i) => (i ? withA[i - 1].amount - f.amount : 1 - f.amount));
    check(
      withA.length >= 2 && partial.length >= 2 && withA.at(-1).amount < 0.4 && steps.every((d) => d >= -1e-6),
      `${name}: it dips out over several frames (never a one-frame drop)`,
      `${withA.length} frame(s), last ${withA.at(-1)?.amount.toFixed(3)}, out after ${ms} ms`,
    );
    check(ms != null && ms >= 150 && ms <= 1000, `${name}: the dip takes about 0.25 s`, `${ms} ms`);
    check(withA.every((f) => f.source), `${name}: its pixels stay loaded while it is on screen`);
    if (next === B) {
      const up = res.frames.slice(withA.length).filter((f) => f.key === B);
      check(!!gone && up.length > 0 && up.at(-1).amount >= 0.999, `${name}: then the other still comes up`, `B frames ${up.length}, last ${up.at(-1)?.amount.toFixed(3)}`);
    } else {
      check(!!gone && res.frames.slice(withA.length).every((f) => f.key === null), `${name}: then nothing is drawn`);
    }
    check(res.loadedAfter === false, `${name}: once it is out, its pixels are unloaded`);
  }

  const both = [still(A), still(B)];
  let res = await scenario("switched off", both, project([still(A, { stageOff: true }), still(B)]));
  if (res) checkFade("switched off", res, B);
  res = await scenario("deleted, another remains", both, project([still(B)]));
  if (res) checkFade("deleted, another remains", res, B);
  res = await scenario("the last still deleted", [still(A)], project([]));
  if (res) checkFade("the last still deleted", res, null);
  res = await scenario("閃爍限制 off", both, project(both, { flashLimit: false, redProtect: true }));
  if (res) {
    checkFade("閃爍限制 off", res, null);
    check(res.frames.slice(0, fadeOut(res.frames).withA.length).every((f) => f.measured), "閃爍限制 off: the fading still is drawn only through the measured pass");
  }
  res = await scenario("LED safe mode off", both, project(both, { enabled: false }));
  if (res) {
    const first = res.frames[0];
    check(!!first && first.key === null && !first.measured, "LED safe mode off: the still goes with the safety pass in the same frame (by design)", brief(res.frames));
    check(res.loadedAfter === false, "LED safe mode off: its pixels are unloaded");
  }
  for (const e of pageErrors) check(false, "page error", e);
  await browser.close();
  console.log(`\n${fails.length ? `${fails.length} check(s) failed` : "all checks passed"}`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
