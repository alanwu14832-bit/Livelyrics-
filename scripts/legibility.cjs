// The lyric-vs-picture contrast of a rendered stage frame (phase 7's legibility guarantee).
//
// measureContrast(page, frame, probe, region?): two PNG screenshots (Buffers) of the same moment of
// the song — `frame` over the picture being checked, `probe` over a flat mid-grey program. The type
// is laid out the same in both (the layout does not depend on the picture), so the probe tells where
// the glyphs are: over flat grey the letters are the pixels that stand out furthest from the grey, in
// the ink's direction (the darkened pocket around light ink goes the other way); other pixels that
// move in the ink's direction, or take a colour over the grey, are the type's own (glow, glitch
// echo, RGB-split fringe, labels) and are not counted as picture. In `frame`, the ratio is the WCAG
// contrast of the median glyph pixel against the 90th-percentile picture pixel in a ring 3 px – 1.2 %
// of the short side around the glyphs (light ink; the 10th percentile for dark ink). `region`
// ({ x0, y0, x1, y1 } fractions of the frame, y down) restricts the glyphs to that box (the display
// word); `textBox` (round 27) adds boxLit / boxEdge, the picture behind the glyphs. Returns { ratio, ink,
// ring, glyphs, ringPx, decor, dark, boxLit, boxEdge }. Runs in the page (a 2D canvas
// decodes the PNGs), so it needs no dependency.
//
// (Round 38: a project with 歌名字卡 on gets its title card measured too, as line -1.)
// As a script (round 10, B3): checks every sung line of the given projects (every project of the
// server without ids) on the song's own program — ≥ 4.5 : 1 for every line, ≥ 7 : 1 for the display
// word (the giant / bled / window word, from the type layer's `data-display` box), and (round 17)
// the mean luma outside the type's box (`data-bounds`) at least half of the same frame's with
// `lyrics=0` (the words never black out the stage):
//
//   BASE=http://localhost:3100 [SHOTS=/tmp/shots] node scripts/legibility.cjs [projectId ...]
//
// Each project's program is swapped for the flat-grey probe while the probe frames are taken (its 立體主角
// left out, round 41: a white letter in the probe was taken for glyphs) and restored afterwards. Exit code 1 when any line fails.
// A song that wears a 音樂祭看板 is measured in its 電影感 (round 46): a poster never draws the program, so the
// probe and the frame were the same picture. Its words are printed on a plate and are checked by the poster's
// own test (scripts/e2e-poster.cjs). The poster is put back on afterwards, with the program.

/** A scene program that draws flat mid-grey (the probe's picture). */
const PROBE_PROGRAM = "vec3 scene(vec2 fc) {\n  return vec3(0.5);\n}\n";
/** What every readable line must meet, and what a display word must meet (scenes/legibility.ts LEGIBLE_MIN / DISPLAY_MIN). */
const LINE_MIN = 4.5;
const DISPLAY_MIN = 7;
/**
 * Round 27 (N1/N6): behind the words. The contrast ring only sees a small pocket next to the glyphs, so
 * a frame striped by threads or rings through the letters still passed. Inside the type box (padded by
 * BOX_PAD; the glyphs' own bounding box from the probe), excluding the glyphs and the type's own decoration: picture lit against light ink (sRGB
 * luma > BOX_LIT) may cover at most BOX_LIT_MAX of it, and at most BOX_EDGE_MAX of neighbouring cells
 * may step by more than BOX_EDGE (busyness). Calibrated on the round-26 audit frames: the emo chorus
 * under threads, the demo's last chorus (rings through the vertical line) and folk 「Oh,」 over the moon
 * fail; city pop's chorus passes.
 */
const BOX_LIT = 0.4;
const BOX_EDGE = 0.12;
const BOX_PAD = 0.02;
const BOX_LIT_MAX = 0.05;
const BOX_EDGE_MAX = 0.05;

async function measureContrast(page, frame, probe, region = null, textBox = false) {
  return page.evaluate(
    async ({ a, b, region, textBox, BOX }) => {
      const load = (src) =>
        new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = src;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const W = ia.naturalWidth;
      const H = ia.naturalHeight;
      const px = (im) => {
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const g = c.getContext("2d");
        g.drawImage(im, 0, 0);
        return g.getImageData(0, 0, W, H).data;
      };
      const A = px(ia);
      const P = px(ib);
      const LUT = new Float32Array(256).map((_, i) => {
        const x = i / 255;
        return x < 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
      });
      const lum = (d, i) => 0.2126 * LUT[d[i]] + 0.7152 * LUT[d[i + 1]] + 0.0722 * LUT[d[i + 2]];
      const N = W * H;
      const La = new Float32Array(N);
      const Sp = new Float32Array(N);
      for (let p = 0; p < N; p++) {
        La[p] = lum(A, p * 4);
        Sp[p] = Math.sqrt(lum(P, p * 4));
      }
      // the probe's grey (its most common level)
      const hist = new Uint32Array(256);
      for (let p = 0; p < N; p++) hist[Math.min(255, Math.floor(Sp[p] * 256))]++;
      let mode = 0;
      for (let k = 1; k < 256; k++) if (hist[k] > hist[mode]) mode = k;
      const grey = (mode + 0.5) / 256;
      // the ink's direction: the side of the grey the most extreme pixels lie on
      const devs = [];
      for (let p = 0; p < N; p++) {
        const d = Sp[p] - grey;
        if (Math.abs(d) > 0.04) devs.push(d);
      }
      if (devs.length < 40) return { ratio: null, glyphs: 0 };
      devs.sort((u, v) => Math.abs(v) - Math.abs(u));
      const top = devs.slice(0, Math.max(40, Math.floor(devs.length * 0.02)));
      const lightInk = top.filter((d) => d > 0).length >= top.length / 2;
      const sgn = lightInk ? 1 : -1;
      const same = top.filter((d) => Math.sign(d) === sgn).map(Math.abs).sort((u, v) => u - v);
      const inkDev = same[Math.floor(same.length / 2)];
      const glyph = new Uint8Array(N);
      const decor = new Uint8Array(N);
      // the region (the display word's box): glyph pixels outside it are the type's own, not measured
      const rx0 = region ? Math.floor(region.x0 * W) : 0;
      const ry0 = region ? Math.floor(region.y0 * H) : 0;
      const rx1 = region ? Math.ceil(region.x1 * W) : W;
      const ry1 = region ? Math.ceil(region.y1 * H) : H;
      // (how coloured the flat probe is by itself: the finish may tint it)
      const chromaAt = (p) => Math.max(P[p * 4], P[p * 4 + 1], P[p * 4 + 2]) - Math.min(P[p * 4], P[p * 4 + 1], P[p * 4 + 2]);
      const tints = new Uint32Array(256);
      for (let p = 0; p < N; p++) tints[chromaAt(p)]++;
      let tint = 0;
      for (let k = 1; k < 256; k++) if (tints[k] > tints[tint]) tint = k;
      for (let p = 0; p < N; p++) {
        const d = (Sp[p] - grey) * sgn;
        const x = p % W;
        const y = (p - x) / W;
        const inRegion = x >= rx0 && x < rx1 && y >= ry0 && y < ry1;
        if (d > inkDev * 0.72) {
          if (inRegion) glyph[p] = 1;
          else decor[p] = 1;
        } else if (d > 0.03) decor[p] = 1;
        // a coloured pixel over the grey probe is the type's own colour too (an RGB-split fringe, an accent echo that
        // happens to match the grey's luminance; round 47: the faint end of one, too, which was counted as edges in the
        // picture behind a short line; what the type darkens round itself is as grey as the probe)
        else if (chromaAt(p) > Math.min(36, tint + 14)) decor[p] = 1;
      }
      const gl = [];
      for (let p = 0; p < N; p++) if (glyph[p]) gl.push(La[p]);
      if (gl.length < 40) return { ratio: null, glyphs: gl.length };
      // distance bands around the glyphs: 1–2 px is the antialiased edge, 3–R px is the ring
      const R = Math.max(5, Math.round(Math.min(W, H) * 0.012));
      const near = new Uint8Array(N);
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          if (!glyph[y * W + x]) continue;
          for (let dy = -R; dy <= R; dy++)
            for (let dx = -R; dx <= R; dx++) {
              const xx = x + dx;
              const yy = y + dy;
              if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
              const q = yy * W + xx;
              const d2 = dx * dx + dy * dy;
              if (d2 <= 4) near[q] = 2;
              else if (d2 <= R * R && near[q] === 0) near[q] = 1;
            }
        }
      const ringL = [];
      let decorN = 0;
      for (let p = 0; p < N; p++) {
        if (near[p] !== 1 || glyph[p]) continue;
        if (decor[p]) {
          decorN++;
          continue;
        }
        ringL.push(La[p]);
      }
      gl.sort((u, v) => u - v);
      ringL.sort((u, v) => u - v);
      const g = gl[Math.floor(gl.length / 2)];
      const ring = ringL.length ? ringL[Math.floor(ringL.length * (lightInk ? 0.9 : 0.1))] : 0;
      const ratio = (Math.max(g, ring) + 0.05) / (Math.min(g, ring) + 0.05);
      // round 27: what the eye sees behind the words — inside the padded type box, the picture pixels
      // (not glyphs, their antialiased edge or the type's own decoration): the fraction lit against the
      // ink (sRGB luma above BOX.lit for light ink, below 1 − BOX.lit for dark ink), and how busy it is
      // (cells of ~1 % of the short side; the fraction of neighbouring cells whose mean luma steps by
      // more than BOX.edge — a stripe, a ring, a disc's rim)
      // the box is the glyphs' own bounding box (the probe's readable letters; the type layer's
      // data-bounds also hold its ornaments and reach far past the words)
      let boxLit = null;
      let boxEdge = null;
      if (textBox) {
        let gx0 = W;
        let gy0 = H;
        let gx1 = -1;
        let gy1 = -1;
        for (let p = 0; p < N; p++) {
          if (!glyph[p]) continue;
          const x = p % W;
          const y = (p - x) / W;
          if (x < gx0) gx0 = x;
          if (x > gx1) gx1 = x;
          if (y < gy0) gy0 = y;
          if (y > gy1) gy1 = y;
        }
        const bx0 = Math.max(0, Math.floor(gx0 - BOX.pad * W));
        const by0 = Math.max(0, Math.floor(gy0 - BOX.pad * H));
        const bx1 = Math.min(W, Math.ceil(gx1 + 1 + BOX.pad * W));
        const by1 = Math.min(H, Math.ceil(gy1 + 1 + BOX.pad * H));
        const cs = Math.max(4, Math.round(Math.min(W, H) * 0.01));
        const ncx = Math.max(1, Math.floor((bx1 - bx0) / cs));
        const ncy = Math.max(1, Math.floor((by1 - by0) / cs));
        const sum = new Float64Array(ncx * ncy);
        const cnt = new Uint32Array(ncx * ncy);
        let litN = 0;
        let picN = 0;
        for (let y = by0; y < by1; y++)
          for (let x = bx0; x < bx1; x++) {
            const p = y * W + x;
            if (glyph[p] || decor[p] || near[p] === 2) continue;
            const i = p * 4;
            const yl = (0.2126 * A[i] + 0.7152 * A[i + 1] + 0.0722 * A[i + 2]) / 255;
            picN++;
            if (lightInk ? yl > BOX.lit : yl < 1 - BOX.lit) litN++;
            const cx = Math.min(ncx - 1, Math.floor((x - bx0) / cs));
            const cy = Math.min(ncy - 1, Math.floor((y - by0) / cs));
            sum[cy * ncx + cx] += yl;
            cnt[cy * ncx + cx]++;
          }
        const full = cs * cs * 0.3;
        let edges = 0;
        let pairs = 0;
        for (let j = 0; j < ncy; j++)
          for (let i = 0; i < ncx; i++) {
            const k = j * ncx + i;
            if (cnt[k] < full) continue;
            const v = sum[k] / cnt[k];
            for (const n of [i + 1 < ncx ? k + 1 : -1, j + 1 < ncy ? k + ncx : -1]) {
              if (n < 0 || cnt[n] < full) continue;
              pairs++;
              if (Math.abs(sum[n] / cnt[n] - v) > BOX.edge) edges++;
            }
          }
        boxLit = picN ? litN / picN : null;
        boxEdge = pairs ? edges / pairs : null;
      }
      return { ratio, ink: g, ring, glyphs: gl.length, ringPx: ringL.length, decor: decorN, dark: !lightInk, boxLit, boxEdge };
    },
    { a: `data:image/png;base64,${frame.toString("base64")}`, b: `data:image/png;base64,${probe.toString("base64")}`, region, textBox, BOX: { lit: BOX_LIT, edge: BOX_EDGE, pad: BOX_PAD } },
  );
}

/**
 * Round 17: the mean luma (0–255, Rec. 709) of a PNG outside a box ({ x0, y0, x1, y1 } fractions,
 * y down; null = the whole frame). Runs in the page like measureContrast.
 */
async function outsideLuma(page, png, box = null) {
  return page.evaluate(
    async ({ a, box }) => {
      const im = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = a;
      });
      const W = Math.min(480, im.naturalWidth);
      const H = Math.round((W * im.naturalHeight) / im.naturalWidth);
      const c = document.createElement("canvas");
      c.width = W;
      c.height = H;
      const g = c.getContext("2d");
      g.drawImage(im, 0, 0, W, H);
      const d = g.getImageData(0, 0, W, H).data;
      let s = 0;
      let n = 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          if (box && x >= box.x0 * W && x < box.x1 * W && y >= box.y0 * H && y < box.y1 * H) continue;
          const i = (y * W + x) * 4;
          s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          n++;
        }
      return n ? s / n : null;
    },
    { a: `data:image/png;base64,${png.toString("base64")}`, box },
  );
}

/** The picture away from the words may lose at most half its light to them (a 鏤空窗 plate over the stage fails). */
const OUTSIDE_KEEP = 0.5;
/** …measured only where the picture has some light to lose (mean luma, 0–255). */
const OUTSIDE_FLOOR = 8;

module.exports = { measureContrast, outsideLuma, PROBE_PROGRAM, LINE_MIN, DISPLAY_MIN, OUTSIDE_KEEP, OUTSIDE_FLOOR, BOX_LIT, BOX_EDGE, BOX_LIT_MAX, BOX_EDGE_MAX };

// ---------------------------------------------------------------------------
// the check (run as a script)
// ---------------------------------------------------------------------------

if (require.main === module) {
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
  const BASE = process.env.BASE || "http://localhost:3100";
  const SHOTS = process.env.SHOTS || "";
  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
  const ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--autoplay-policy=no-user-gesture-required"];
  const ids = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  // LEGIBILITY_LINES=3,7,@28.1 — only these line indices / the lines sung at these song times (calibration runs)
  const ONLY = (process.env.LEGIBILITY_LINES || "")
    .split(",")
    .filter(Boolean)
    .map((x) => (x.startsWith("@") ? { t: Number(x.slice(1)) } : { index: Number(x) }));
  const W = Number(process.env.LEGIBILITY_WIDTH || 1280);
  const H = Math.round((W * 9) / 16);

  const api = async (method, url, body) => {
    const res = await fetch(BASE + url, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
    if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${await res.text()}`);
    return res.json();
  };
  /** the moment a line is read: settled after its entrance, well inside its time (capture.cjs uses the same) */
  const momentOf = (l) => Math.round((l.start + Math.min(2.2, Math.max(0.8, (l.end - l.start) * 0.55))) * 100) / 100;

  // m11: the project whose program is swapped for the grey probe right now — restored on an error, on
  // Ctrl-C (SIGINT) or a kill (SIGTERM), not only when the probe frames finish
  let swapped = null;
  // one restore in flight at a time: the signal handler and the error path (Playwright closes the
  // browser on the same signal, so a grab throws) wait for the same request before exiting
  let restoring = Promise.resolve();
  const restore = () => {
    if (swapped) {
      const { id, plan } = swapped;
      swapped = null;
      restoring = restoring.then(() =>
        api("PATCH", `/api/projects/${id}`, { plan }).then(
          () => console.error(`（已還原 ${id} 的畫面）`),
          (e) => console.error(`無法還原 ${id} 的畫面：${e.message}`),
        ),
      );
    }
    return restoring;
  };
  for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => restore().finally(() => process.exit(130)));

  (async () => {
    const browser = await chromium.launch({ args: ARGS });
    const context = await browser.newContext({ viewport: { width: W, height: H } });
    context.setDefaultNavigationTimeout(90000);
    const measurePage = await context.newPage();
    const grab = async (id, t, extra = "") => {
      const p = await context.newPage();
      await p.setViewportSize({ width: W, height: H });
      await p.goto(`${BASE}/stage-lab?project=${id}&program=plan&chrome=0&play=0&aq=0&t=${t}${extra}`, { waitUntil: "load" });
      await p
        .waitForFunction(() => document.querySelector("[data-stage-backend]")?.getAttribute("data-scene-program") === "ready", null, { timeout: 60000 })
        .catch(() => {});
      // round 42: a song with a 雕塑畫面 — its own passes compile after the flat stand-in is up
      if (extra.includes("model=0") === false && wearsPiece.has(id)) {
        await p
          .waitForFunction(() => /drawn|failed/.test(document.querySelector("[data-scene-monument]")?.getAttribute("data-scene-monument") ?? ""), null, { timeout: 90000 })
          .catch(() => {});
        if ((await p.locator("[data-scene-monument]").first().getAttribute("data-scene-monument")) !== "drawn") console.warn(`  ! ${id} t=${t}: the 雕塑畫面 was not drawn; this frame shows its flat stand-in`);
      }
      // round 47: a song with a 立體主角 — its file is fetched after the page has loaded, and its place is empty until then
      if (extra.includes("model=0") === false && wearsModel.has(id)) {
        await p
          .waitForFunction(() => /drawn|failed/.test(document.querySelector("[data-scene-sculpture]")?.getAttribute("data-scene-sculpture") ?? ""), null, { timeout: 90000 })
          .catch(() => {});
        if ((await p.locator("[data-scene-sculpture]").first().getAttribute("data-scene-sculpture")) !== "drawn") console.warn(`  ! ${id} t=${t}: the 立體主角 was not drawn; this frame is measured without it`);
      }
      // round 30: a song with AI 背景圖 — wait until a frame has drawn the still (absent: no stills on stage)
      await p
        .waitForFunction(() => {
          const flag = document.querySelector("[data-stage-background]")?.getAttribute("data-stage-background");
          return flag == null || flag === "on";
        }, null, { timeout: 8000 })
        .catch(() => console.warn(`  ! ${id} t=${t}: the AI 背景圖 never reached the stage within 8 s; this frame is measured without it`));
      await p.waitForTimeout(2500);
      const info = await p.evaluate(() => {
        const el = document.querySelector("[data-type-layer]");
        return { display: el?.getAttribute("data-display") ?? null, bounds: el?.getAttribute("data-bounds") ?? null, recipe: el?.getAttribute("data-recipe") ?? null, text: el?.textContent ?? "" };
      });
      const png = await p.screenshot();
      await p.close();
      return { png, ...info };
    };
    const rows = [];
    const wearsPiece = new Set();
    const wearsModel = new Set();
    let failures = 0;
    const list = ids.length ? ids : (await api("GET", "/api/projects")).map((p) => p.id);
    for (const id of list) {
      const project = await api("GET", `/api/projects/${id}`);
      const plan = project.plan;
      const program = plan?.sceneProgram;
      const title = project.meta?.title ?? id;
      if (program?.monument && program.enabled !== false) wearsPiece.add(id);
      if (program?.sculpture && program.enabled !== false) wearsModel.add(id);
      if (!plan?.typeSystem) {
        console.log(`-- ${title}: no type system, skipped`);
        continue;
      }
      const duration = project.meta?.duration || project.analysis?.duration || 0;
      const lines = (project.lyrics?.lines ?? [])
        .map((l, i, all) => ({ ...l, end: l.end ?? all[i + 1]?.start ?? duration, index: i }))
        .filter((l) => l.text && l.text.trim() && l.end - l.start > 0.9)
        .filter((l) => !ONLY.length || ONLY.some((o) => (o.t == null ? o.index === l.index : o.t >= l.start && o.t < l.end)));
      // round 38: 歌名字卡 is words on the wall too. With the song's card on, its moment in the intro is
      // measured like a line (index -1; LEGIBILITY_LINES=-1 measures it alone). The window is
      // src/lib/type/title-card.ts's: in at 0.8 s, out 1 s before the first sung line, 8 s at most,
      // never under 2.5 s.
      const cardTitle = String(project.meta?.title ?? "").replace(/\s+/g, " ").trim();
      if (project.output?.titleCard === true && cardTitle && Array.from(cardTitle).length <= 40) {
        const starts = (project.lyrics?.lines ?? []).filter((l) => l.text && l.text.trim() && Number.isFinite(l.start)).map((l) => l.start);
        const limit = starts.length ? Math.min(...starts) - 1 : duration > 0 ? duration : Infinity;
        const out = Math.min(limit, 0.8 + 8);
        const card = { index: -1, text: `歌名字卡「${cardTitle}」`, start: 0.8, end: out };
        if (out - 0.8 >= 2.5 && (!ONLY.length || ONLY.some((o) => o.index === -1 || (o.t != null && o.t >= card.start && o.t < card.end)))) lines.unshift(card);
      }
      if (!lines.length) {
        console.log(`-- ${title}: no sung lines, skipped`);
        continue;
      }
      console.log(`-- ${title} (${id}): ${lines.length} lines${program ? `, ${program.recipe ?? program.title}` : ", built-in scenes"}`);
      // round 46: a song that wears a 看板 is measured in its 電影感 (the poster is off for the probe and the frames)
      const worn = plan.poster?.on === true;
      const cinema = worn ? { ...plan, poster: { ...plan.poster, on: false } } : plan;
      // the probe: the same moments over flat grey (where the glyphs are). From here on restore() puts the
      // song back as it was, also from the error path below and on Ctrl-C.
      const probes = new Map();
      swapped = { id, plan };
      const grey = program
        ? { ...program, source: PROBE_PROGRAM, title: "灰階探針" }
        : { version: 1, engine: "manual", title: "灰階探針", concept: "", source: PROBE_PROGRAM, sections: [], enabled: true };
      await api("PATCH", `/api/projects/${id}`, { plan: { ...cinema, sceneProgram: grey } });
      for (const l of lines) probes.set(l.index, await grab(id, momentOf(l), "&background=0&model=0"));
      if (worn) await api("PATCH", `/api/projects/${id}`, { plan: cinema });
      else await restore();
      for (const l of lines) {
        const t = momentOf(l);
        const probe = probes.get(l.index);
        const frame = await grab(id, t);
        const all = await measureContrast(measurePage, frame.png, probe.png, null, true);
        let display = null;
        const box = (probe.display ?? frame.display ?? "").split(",").map(Number);
        if (box.length === 4 && box.every(Number.isFinite)) {
          display = await measureContrast(measurePage, frame.png, probe.png, { x0: Math.max(0, box[0] - 0.01), y0: Math.max(0, box[1] - 0.01), x1: Math.min(1, box[2] + 0.01), y1: Math.min(1, box[3] + 0.01) });
        }
        const lineOk = all.ratio == null ? false : all.ratio >= LINE_MIN;
        const displayOk = display == null || display.ratio == null || display.ratio >= DISPLAY_MIN;
        // round 17: the same moment with the lyrics off — the picture outside the type's box keeps at
        // least half its light (a frame-filling 鏤空窗 put the demo's chorus on a near-black wall)
        const bare = await grab(id, t, "&lyrics=0");
        const tb = (probe.bounds ?? frame.bounds ?? "").split(",").map(Number);
        const tbox = tb.length === 4 && tb.every(Number.isFinite) ? { x0: Math.max(0, tb[0] - 0.02), y0: Math.max(0, tb[1] - 0.02), x1: Math.min(1, tb[2] + 0.02), y1: Math.min(1, tb[3] + 0.02) } : null;
        const outWith = await outsideLuma(measurePage, frame.png, tbox);
        const outBare = await outsideLuma(measurePage, bare.png, tbox);
        const keep = outWith != null && outBare != null && outBare >= OUTSIDE_FLOOR ? outWith / outBare : null;
        const pictureOk = keep == null || keep >= OUTSIDE_KEEP;
        // round 27: nothing fights the words — the box behind them is dark and calm
        const boxOk = (all.boxLit == null || all.boxLit <= BOX_LIT_MAX) && (all.boxEdge == null || all.boxEdge <= BOX_EDGE_MAX);
        const ok = lineOk && displayOk && pictureOk && boxOk;
        if (!ok) failures++;
        rows.push({ project: title, id, line: l.index, t, text: l.text, recipe: frame.recipe, ratio: all.ratio, display: display?.ratio ?? null, glyphs: all.glyphs, outside: outWith, outsideBare: outBare, keep, boxLit: all.boxLit, boxEdge: all.boxEdge, ok });
        console.log(`${ok ? "PASS" : "FAIL"} ${title} #${l.index} @${t}s ${frame.recipe ?? "?"} ${all.ratio == null ? "—" : all.ratio.toFixed(2)}:1${display ? ` display ${display.ratio == null ? "—" : display.ratio.toFixed(2)}:1` : ""} picture ${keep == null ? "—" : `${Math.round(keep * 100)}%`} behind lit ${all.boxLit == null ? "—" : `${(all.boxLit * 100).toFixed(1)}%`} edges ${all.boxEdge == null ? "—" : `${(all.boxEdge * 100).toFixed(1)}%`} 「${l.text}」`);
        if (SHOTS) fs.writeFileSync(path.join(SHOTS, `legibility-${title.replace(/[^\w一-鿿-]+/g, "_")}-${l.index}.png`), frame.png);
      }
      await restore();
    }
    await browser.close();
    if (SHOTS) fs.writeFileSync(path.join(SHOTS, "legibility.json"), JSON.stringify(rows, null, 2));
    const measured = rows.filter((r) => r.ratio != null);
    const displays = rows.filter((r) => r.display != null);
    const worst = measured.length ? Math.min(...measured.map((r) => r.ratio)) : null;
    const worstDisplay = displays.length ? Math.min(...displays.map((r) => r.display)) : null;
    const keeps = rows.filter((r) => r.keep != null);
    const worstKeep = keeps.length ? Math.min(...keeps.map((r) => r.keep)) : null;
    const worstBoxLit = Math.max(0, ...rows.map((r) => r.boxLit ?? 0));
    const worstBoxEdge = Math.max(0, ...rows.map((r) => r.boxEdge ?? 0));
    console.log(`\n${rows.length - failures}/${rows.length} lines pass (≥ ${LINE_MIN}:1 every line, ≥ ${DISPLAY_MIN}:1 display words, the picture outside the words ≥ ${OUTSIDE_KEEP * 100}% of its light with the lyrics off, behind the words ≤ ${BOX_LIT_MAX * 100}% lit and ≤ ${BOX_EDGE_MAX * 100}% edges); behind the words at worst ${(worstBoxLit * 100).toFixed(1)}% lit, ${(worstBoxEdge * 100).toFixed(1)}% edges; picture kept at worst ${worstKeep == null ? "—" : `${Math.round(worstKeep * 100)}%`}; worst line ${worst == null ? "—" : worst.toFixed(2)}:1, worst display word ${worstDisplay == null ? "—" : worstDisplay.toFixed(2)}:1 over ${displays.length} display words`);
    process.exit(failures ? 1 : 0);
  })().catch(async (e) => {
    console.error(e);
    await restore();
    process.exit(1);
  });
}
