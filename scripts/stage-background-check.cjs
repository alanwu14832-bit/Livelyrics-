// AI 背景圖 on the real renderer: bundles StageRenderer and the stage's background helpers
// (src/lib/stage/media/background.ts) with the esbuild already in node_modules, runs them in headless
// Chromium (SwiftShader; WebGL2 and forced WebGL1) and checks, pixel by pixel:
//   - a blackout look with a still is a black frame (the helper draws nothing; the renderer also
//     refuses a draw whose opacity is under 0.01);
//   - the console's 畫面強度 at 0 gives a black frame;
//   - a still without decoded pixels leaves the frame identical to no still;
//   - inside the padded lyric box (text box ± 0.02, what scripts/legibility.cjs measures) the still
//     adds nothing once the clearance has attacked, and it is back past the feather;
//   - the still's largest contribution stays under the cap (luma 0.16, 0.25 per channel), after the
//     LED brightness gain;
//   - with the safety gate closed (no LED safety pass, or no flash measurement) the still is absent;
//   - half-way through a transition into blackout the still is at about half strength.
// No server, no network, no paid image: the stills are drawn into canvases here.
//
// Usage: node scripts/stage-background-check.cjs        (SHOTS=<dir> also writes JPEG frames)
// Exit code 1 when any check fails.

const fs = require("node:fs");
const path = require("node:path");

const REPO = path.resolve(__dirname, "..");
const SHOTS = process.env.SHOTS || "";
const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"];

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

/** The page side: written in TypeScript against the repo's own modules, bundled below. */
const ENTRY = String.raw`
import { StageRenderer, type BackgroundDraw, type RenderRequest, type SafetyDraw, type SceneDraw } from "@/lib/stage/gl/renderer";
import {
  BACKGROUND_FEATHER, BACKGROUND_LUMA_CAP, NO_CLEARANCE, backgroundDraw, stepClearance,
  type BackgroundFrame, type BackgroundState, type Box, type Clearance,
} from "@/lib/stage/media/background";
import { parseHex, type RGB } from "@/lib/stage/color";

type Px = Uint8ClampedArray;
const out: Record<string, unknown> = {};

function canvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}
/** a hazy night still: dark sky gradient, a pale moon, ridges, fine grain (the busy kind for the words) */
function hazy(w: number, h: number, moon: [number, number]) {
  const c = canvas(w, h);
  const g = c.getContext("2d")!;
  const sky = g.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#1a2233");
  sky.addColorStop(0.6, "#56607a");
  sky.addColorStop(1, "#0b0d12");
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#f4f1e6";
  g.beginPath();
  g.arc(moon[0] * w, moon[1] * h, Math.min(w, h) * 0.09, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = "#20242c";
  g.beginPath();
  g.moveTo(0, h * 0.78);
  for (let x = 0; x <= w; x += w / 24) g.lineTo(x, h * (0.7 + 0.08 * Math.sin(x / w * 9) + 0.04 * Math.sin(x / w * 31)));
  g.lineTo(w, h);
  g.lineTo(0, h);
  g.fill();
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = i % 2 ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.35)";
    g.fillRect((i * 7919) % w, (i * 104729) % h, 2, 2);
  }
  return c;
}
function white(w = 160, h = 90) {
  const c = canvas(w, h);
  const g = c.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, w, h);
  return c;
}

const uniforms = (intensity: number) => ({
  time: 3, clock: 3, bg: [0.02, 0.02, 0.03] as RGB, primary: [0.9, 0.5, 0.2] as RGB, accent: [0.2, 0.6, 0.9] as RGB,
  speed: 0.3, density: 0.5, intensity, reactivity: 0, level: 0, bass: 0, onset: 0, beat: 0, beatIndex: 0, energy: 0, pulse: 0, seed: 1,
});
const scene = (id: string, intensity = 0.25): SceneDraw => ({ scene: id as never, lookKey: id + intensity, uniforms: uniforms(intensity), program: null });
const safety = (gain = 1, measure = true): SafetyDraw => ({ soften: 0, gain, alpha: 1, measure: measure ? { cols: 32, rows: 18, sync: true } : null });
const look = (sceneId: string, colorway: string[] = ["#05060a", "#ffffff", "#ffffff"]) => ({ scene: sceneId, colorway });
const frameOf = (o: Partial<BackgroundFrame> = {}): BackgroundFrame => ({ current: look("gradient"), previous: null, progress: null, master: 1, color: parseHex, ...o });
const shown = (clearance: Clearance = NO_CLEARANCE): BackgroundState => ({ fade: { id: "still", level: 1, rise: 1 }, clearance });

function pixels(c: HTMLCanvasElement): Px {
  const g = canvas(c.width, c.height).getContext("2d")!;
  g.drawImage(c, 0, 0);
  return g.getImageData(0, 0, c.width, c.height).data;
}
function stats(p: Px) {
  let max = 0;
  let maxLuma = 0;
  let sum = 0;
  for (let i = 0; i < p.length; i += 4) {
    max = Math.max(max, p[i], p[i + 1], p[i + 2]);
    const l = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
    maxLuma = Math.max(maxLuma, l);
    sum += l;
  }
  return { max, maxLuma: +maxLuma.toFixed(2), mean: +(sum / (p.length / 4)).toFixed(2) };
}
/** largest per-channel difference of b against a, inside a box (fractions, y down), and the mean luma rise */
function diff(a: Px, b: Px, w: number, h: number, box: Box = [0, 0, 1, 1]) {
  let max = 0;
  let rise = 0;
  let n = 0;
  const x0 = Math.max(0, Math.floor(box[0] * w));
  const x1 = Math.min(w, Math.ceil(box[2] * w));
  const y0 = Math.max(0, Math.floor(box[1] * h));
  const y1 = Math.min(h, Math.ceil(box[3] * h));
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) max = Math.max(max, Math.abs(b[i + k] - a[i + k]));
      rise += 0.2126 * (b[i] - a[i]) + 0.7152 * (b[i + 1] - a[i + 1]) + 0.0722 * (b[i + 2] - a[i + 2]);
      n++;
    }
  return { max, rise: n ? +(rise / n).toFixed(3) : 0 };
}

async function suite(name: string, forceWebGL1: boolean) {
  const W = 320;
  const H = 180;
  const c = canvas(W, H);
  const errors: string[] = [];
  const r = StageRenderer.create(c, { forceWebGL1, preserveDrawingBuffer: true, onError: (m: string) => errors.push(m) });
  if (!r) {
    out[name] = { error: "no renderer" };
    return;
  }
  r.setSize(W, H);
  const notReady = await r.ensureReady(["gradient"], true, 30000, true, false, null);
  const res: Record<string, unknown> = { kind: r.kind, notReady, safetyState: r.safetyState() };
  const draw = (o: Partial<RenderRequest>): Px => {
    r.resetSafetyFeedback();
    const ok = r.render({ current: scene("gradient"), previous: null, transition: null, clock: 0, ...o });
    if (!ok) errors.push("render returned false");
    return pixels(c);
  };
  const src = hazy(320, 180, [0.72, 0.28]);
  const pix = { source: src, width: src.width, height: src.height, version: 0 };
  const W1 = white();
  const wpix = { source: W1, width: W1.width, height: W1.height, version: 0 };
  // the raw draw (bypassing the helper) proves each renderer-level guard is not vacuous
  const raw = (amount: number, p = wpix, clear: Clearance = NO_CLEARANCE) => backgroundDraw({ id: p === wpix ? "white" : "still" } as never, p, W / H, shown(clear), frameOf({ master: amount }));

  // 1. blackout look + still: the helper draws nothing; the renderer refuses opacity < 0.01; at full opacity it would show
  const blackNo = draw({ current: scene("blackout"), safety: safety() });
  const viaHelper = backgroundDraw({ id: "white" } as never, wpix, W / H, shown(), frameOf({ current: look("blackout") }));
  const blackHelper = draw({ current: scene("blackout"), safety: safety(), background: viaHelper });
  const blackTiny = draw({ current: scene("blackout"), safety: safety(), background: { ...raw(1)!, amount: 0.005 } });
  const blackFull = draw({ current: scene("blackout"), safety: safety(), background: raw(1) });
  res.blackout = { helperDraw: viaHelper, noStill: stats(blackNo), helper: stats(blackHelper), opacityBelowMin: stats(blackTiny), forcedFull: stats(blackFull) };

  // 2. 畫面強度 0: the scene is black (intensity × master) and the still goes with it
  const zeroNo = draw({ current: scene("gradient", 0), safety: safety() });
  const zeroHelper = draw({ current: scene("gradient", 0), safety: safety(), background: backgroundDraw({ id: "white" } as never, wpix, W / H, shown(), frameOf({ master: 0 })) });
  res.intensity0 = { noStill: stats(zeroNo), helper: stats(zeroHelper) };

  // 3. no decoded pixels: identical to no still
  const base = draw({ current: scene("gradient"), safety: safety() });
  const noSrc = draw({ current: scene("gradient"), safety: safety(), background: { ...raw(1, pix)!, source: null } });
  const noSrcHelper = backgroundDraw({ id: "still" } as never, { source: null, width: 0, height: 0, version: 0 }, W / H, shown(), frameOf());
  res.noSource = { helperDraw: noSrcHelper, diff: diff(base, noSrc, W, H) };

  // 4. the words' clearance once it has attacked (0.3 s at 60 fps of a showing line)
  const text: Box = [0.25, 0.42, 0.75, 0.58];
  let clear: Clearance = NO_CLEARANCE;
  for (let f = 0; f < 18; f++) clear = stepClearance(clear, text, true, 1 / 60);
  const pad: Box = [text[0] - 0.02, text[1] - 0.02, text[2] + 0.02, text[3] + 0.02];
  const dim = scene("gradient", 0.12);
  const dimNo = draw({ current: dim, safety: safety() });
  const dimStill = draw({ current: dim, safety: safety(), background: backgroundDraw({ id: "still" } as never, pix, W / H, shown(clear), frameOf()) });
  const f2 = 2 * BACKGROUND_FEATHER + 0.03;
  res.clearance = {
    amount: +clear.amount.toFixed(4),
    insidePaddedBox: diff(dimNo, dimStill, W, H, pad),
    pastFeatherLeft: diff(dimNo, dimStill, W, H, [0, 0, Math.max(0.01, text[0] - f2), 1]),
    pastFeatherBelow: diff(dimNo, dimStill, W, H, [0, Math.min(0.99, text[3] + f2), 1, 1]),
  };

  // 5. the cap: a white still in a white palette over a black scene, with and without the LED gain
  const capFull = draw({ current: scene("gradient", 0), safety: safety(), background: raw(1) });
  const capGain = draw({ current: scene("gradient", 0), safety: safety(0.85), background: raw(1) });
  res.cap = { gain1: stats(capFull), gain085: stats(capGain), lumaCap: BACKGROUND_LUMA_CAP };

  // 6. the gate: no safety pass, or no flash measurement, means no still
  const gateOff = draw({ current: scene("gradient", 0), safety: null, background: raw(1) });
  const gateNoMeasure = draw({ current: scene("gradient", 0), safety: safety(1, false), background: raw(1) });
  res.gate = { safetyNull: stats(gateOff), measureNull: stats(gateNoMeasure) };

  // 7. half-way into a blackout transition the still is at about half strength
  const half = backgroundDraw({ id: "white" } as never, wpix, W / H, shown(), frameOf({ current: look("blackout"), previous: look("gradient"), progress: 0.5 }));
  const halfPx = draw({ current: scene("gradient", 0), safety: safety(), background: half });
  res.transition = { amount: half ? +half.amount.toFixed(3) : 0, half: stats(halfPx), full: stats(capFull) };

  res.errors = errors;
  out[name] = res;
  r.dispose();
}

/** JPEG frames for the record: a still under a dim scene with a line cleared, 16:9 and 9:16. */
async function frames() {
  const shots: Record<string, string> = {};
  for (const [label, w, h, text] of [
    ["16x9-line", 640, 360, [0.25, 0.44, 0.75, 0.56]],
    ["9x16-line", 360, 640, [0.12, 0.62, 0.88, 0.7]],
  ] as Array<[string, number, number, Box]>) {
    const c = canvas(w, h);
    const r = StageRenderer.create(c, { preserveDrawingBuffer: true });
    if (!r) continue;
    r.setSize(w, h);
    await r.ensureReady(["gradient", "nebula"], true, 30000, true, false, null);
    const src = hazy(w, h, w > h ? [0.74, 0.26] : [0.66, 0.2]);
    let clear: Clearance = NO_CLEARANCE;
    for (let f = 0; f < 18; f++) clear = stepClearance(clear, text, true, 1 / 60);
    const bg = backgroundDraw({ id: "still" } as never, { source: src, width: w, height: h, version: 0 }, w / h, shown(clear), frameOf({ current: look("nebula", ["#06070c", "#d9a35b", "#5b7fd9"]) }));
    // a quiet section (a dim gradient: the still fills its dark ground) and a busier one (nebula: the still only where it is dark)
    for (const [name, id, intensity, b] of [["quiet-without", "gradient", 0.12, null], ["quiet-with", "gradient", 0.12, bg], ["nebula-with", "nebula", 0.3, bg]] as const) {
      r.resetSafetyFeedback();
      r.render({ current: { ...scene(id, intensity), uniforms: { ...uniforms(intensity), primary: [0.85, 0.64, 0.36], accent: [0.36, 0.5, 0.85] } }, previous: null, transition: null, clock: 0, safety: safety(0.85), background: b });
      // mark the padded lyric box for the reader
      const g = canvas(w, h).getContext("2d")!;
      g.drawImage(c, 0, 0);
      g.strokeStyle = "rgba(255,80,80,0.9)";
      g.setLineDash([4, 3]);
      g.strokeRect((text[0] - 0.02) * w, (text[1] - 0.02) * h, (text[2] - text[0] + 0.04) * w, (text[3] - text[1] + 0.04) * h);
      shots[label + "-" + name] = g.canvas.toDataURL("image/jpeg", 0.9);
    }
    r.dispose();
  }
  out.shots = shots;
}

(async () => {
  try {
    await suite("webgl2", false);
    await suite("webgl1", true);
    await frames();
  } catch (e) {
    out.error = String((e as Error)?.stack ?? e);
  }
  (window as unknown as { __result: unknown }).__result = out;
})();
`;

async function bundle() {
  const esbuild = require(path.join(REPO, "node_modules/esbuild"));
  const r = await esbuild.build({
    stdin: { contents: ENTRY, resolveDir: REPO, loader: "ts", sourcefile: "stage-background-entry.ts" },
    bundle: true,
    write: false,
    format: "iife",
    target: "es2022",
    platform: "browser",
    tsconfig: path.join(REPO, "tsconfig.json"),
    logLevel: "silent",
  });
  return r.outputFiles[0].text;
}

(async () => {
  const code = await bundle();
  const { chromium } = loadPlaywright();
  const browser = await chromium.launch({ args: ARGS });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.setContent("<!doctype html><html><head><meta charset=utf-8></head><body></body></html>");
  await page.addScriptTag({ content: code });
  await page.waitForFunction(() => window.__result, null, { timeout: 180000 });
  const out = await page.evaluate(() => window.__result);
  await browser.close();

  const fails = [];
  const check = (ok, label, detail) => {
    console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
    if (!ok) fails.push(label);
  };
  if (out.error) check(false, "page", out.error);
  for (const e of pageErrors) check(false, "page error", e);
  const CAP_MAX = Math.round(0.25 * 255) + 1;
  for (const name of ["webgl2", "webgl1"]) {
    const s = out[name];
    if (!s || s.error) {
      check(false, `${name}: renderer`, s?.error ?? "missing");
      continue;
    }
    console.log(`\n${name} (${s.kind}; safety ${s.safetyState}; not ready: ${JSON.stringify(s.notReady)})`);
    check(s.blackout.noStill.max === 0, `${name}: blackout without a still is black`, JSON.stringify(s.blackout.noStill));
    check(s.blackout.helperDraw === null && s.blackout.helper.max === 0, `${name}: blackout look + still → black frame (helper draws nothing)`, JSON.stringify(s.blackout.helper));
    check(s.blackout.opacityBelowMin.max === 0, `${name}: the renderer refuses a still under 0.01 opacity`, JSON.stringify(s.blackout.opacityBelowMin));
    check(s.blackout.forcedFull.max > 20, `${name}: (control) the same still at full opacity would show over black`, JSON.stringify(s.blackout.forcedFull));
    check(s.intensity0.noStill.max === 0 && s.intensity0.helper.max === 0, `${name}: 畫面強度 0 + still → black frame`, JSON.stringify(s.intensity0.helper));
    check(s.noSource.helperDraw === null && s.noSource.diff.max === 0, `${name}: no decoded still → pixel-identical to no still`, JSON.stringify(s.noSource.diff));
    check(s.clearance.amount > 0.99, `${name}: clearance attacked within 0.3 s`, String(s.clearance.amount));
    check(s.clearance.insidePaddedBox.max <= 1, `${name}: inside the padded lyric box the still adds nothing measurable`, JSON.stringify(s.clearance.insidePaddedBox));
    check(s.clearance.pastFeatherLeft.rise > 2 || s.clearance.pastFeatherBelow.rise > 2, `${name}: (control) past the feather the still is there`, JSON.stringify({ left: s.clearance.pastFeatherLeft, below: s.clearance.pastFeatherBelow }));
    check(s.cap.gain1.max <= CAP_MAX && s.cap.gain1.maxLuma <= s.cap.lumaCap * 255 + 1.5, `${name}: largest contribution within the cap (luma ≤ ${(s.cap.lumaCap * 255).toFixed(1)}, channel ≤ ${CAP_MAX})`, JSON.stringify(s.cap.gain1));
    check(s.cap.gain085.max <= s.cap.gain1.max, `${name}: the LED brightness gain applies on top`, JSON.stringify(s.cap.gain085));
    check(s.gate.safetyNull.max === 0 && s.gate.measureNull.max === 0, `${name}: safety gate closed → still absent`, JSON.stringify(s.gate));
    check(Math.abs(s.transition.amount - 0.5) < 0.01 && s.transition.half.mean < s.transition.full.mean * 0.65 && s.transition.half.mean > s.transition.full.mean * 0.35, `${name}: half-way into blackout the still is at about half`, JSON.stringify(s.transition));
    for (const e of s.errors) check(false, `${name}: renderer error`, e);
  }
  if (SHOTS && out.shots) {
    fs.mkdirSync(SHOTS, { recursive: true });
    for (const [label, url] of Object.entries(out.shots)) {
      const file = path.join(SHOTS, `stage-background-${label}.jpg`);
      fs.writeFileSync(file, Buffer.from(String(url).split(",")[1], "base64"));
      console.log(`frame: ${file}`);
    }
  }
  console.log(`\n${fails.length ? `${fails.length} check(s) failed` : "all checks passed"}`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
