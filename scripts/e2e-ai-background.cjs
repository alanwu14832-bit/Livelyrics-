// API-level end-to-end check of AI 背景圖 (round 30) against a production server and this repo's
// image stub (scripts/image-stub.cjs, started in-process here). No browser.
//
//   NEXT_DIST_DIR=.next-srv npm run build
//   node scripts/lrclib-stub.cjs                       (LRCLIB_STUB_PORT=3455)
//   LIVELYRICS_DATA_DIR=/tmp/livelyrics-e2e-aibg LIVELYRICS_STORAGE=local LIVELYRICS_FREE_SOURCES=off \
//   LIVELYRICS_LRCLIB_URL=http://127.0.0.1:3455/lrclib/api \
//   GEMINI_API_KEY=test AI_BACKGROUND_TEST_BASE_URL=http://127.0.0.1:3456 \
//   NEXT_DIST_DIR=.next-srv npx next start -p 3354
//   BASE=http://localhost:3354 STUB_PORT=3456 node scripts/e2e-ai-background.cjs
//
// Then the "stored stills keep working without a key" phase: stop the server, start it again on the
// same data dir WITHOUT GEMINI_API_KEY, and run
//   PHASE=nokey BASE=http://localhost:3354 node scripts/e2e-ai-background.cjs
// (the first phase leaves the song id in $TMPDIR/livelyrics-e2e-ai-background.json).
//
// Phase 1 checks: GET answers the state; one POST buys exactly one still (stub saw the cheap model,
// the output's 16:9, the key in a header only, no song words in the prompt); a stale expectCalls is
// 409 with no provider request; model-not-found falls back to the next id and counts once; a 429
// gives the call back; a 200 without an image keeps it; a blocked description gives it back and says
// pressing again will not help; the kept cap (3) refuses without a request;
// stageOff PATCH; deleting a still frees its place while calls never go back; the still is served
// like any asset; a cross-site POST is refused; the call ceiling is reported.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createImageStub } = require("./image-stub.cjs");

const BASE = process.env.BASE || "http://localhost:3354";
const STUB_PORT = Number(process.env.STUB_PORT || 3456);
const PHASE = process.env.PHASE || "generate";
const REPO = path.resolve(__dirname, "..");
const STATE_FILE = path.join(os.tmpdir(), "livelyrics-e2e-ai-background.json");
const TITLE = "背景圖測試之歌";
const ARTIST = "測試樂團";

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

async function call(method, url, body, headers = {}) {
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
  return { status: res.status, json, text, headers: res.headers };
}

async function makeSong() {
  const wav = fs.readFileSync(path.join(REPO, "fixtures/demo-song.wav"));
  const lrc = fs.readFileSync(path.join(REPO, "fixtures/demo-lyrics.lrc"), "utf8");
  const form = new FormData();
  form.set("audio", new Blob([wav], { type: "audio/wav" }), "demo-song.wav");
  form.set("meta", JSON.stringify({ title: TITLE, artist: ARTIST, duration: 73 }));
  form.set("analysis", "null");
  const created = await fetch(`${BASE}/api/projects`, { method: "POST", body: form });
  if (!created.ok) throw new Error(`create: ${created.status} ${await created.text()}`);
  const project = await created.json();
  const run = await fetch(`${BASE}/api/projects/${project.id}/process`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lyricsText: lrc }) });
  const text = await run.text();
  if (!/"type":"done"/.test(text)) throw new Error(`process did not finish: ${text.slice(-300)}`);
  return { id: project.id, lyrics: lrc.split("\n").map((l) => l.replace(/^\[[^\]]*\]/, "").trim()).filter((l) => l.length >= 2) };
}

async function phaseGenerate() {
  const stub = createImageStub();
  await stub.listen(STUB_PORT);
  try {
    const status = await call("GET", "/api/status");
    check("server answers /api/status", status.status === 200, `claude=${status.json?.claude} storage=${status.json?.storage?.mode}`);
    const song = await makeSong();
    const base = `/api/projects/${song.id}/ai-backgrounds`;
    console.log(`song ${song.id}`);

    let s = await call("GET", base);
    check("GET answers 200 with the feature on", s.status === 200 && s.json.enabled === true && s.json.provider === "gemini", JSON.stringify({ ...s.json, assets: s.json?.assets?.length }));
    check("a fresh song: kept 0, calls 0, nothing blocked", s.json.kept === 0 && s.json.calls === 0 && !s.json.blocked && s.json.maxKept === 3 && s.json.maxCalls === 9);

    // a cross-site POST never reaches the provider
    const cross = await call("POST", base, { expectCalls: 0 }, { origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    check("a cross-site POST is refused", cross.status === 403 && stub.log().length === 0, `${cross.status} ${cross.json?.error ?? ""}`);

    // 1. one still
    let r = await call("POST", base, { expectCalls: 0 });
    const first = r.json?.assets?.find((a) => a.id === r.json?.created);
    check("one POST buys exactly one still", r.status === 200 && r.json.kept === 1 && r.json.calls === 1 && stub.log().length === 1, `${r.status} ${r.json?.error ?? ""}`);
    check("the still is stored with a server-set origin and the display tag", first?.origin === "ai-background" && first?.tags?.[0] === "AI 生成" && first?.mimeType === "image/png" && first?.width === 1376 && first?.height === 768, JSON.stringify(first));
    const req1 = stub.log()[0] ?? {};
    check("the stub saw the cheap model, 16:9, MINIMAL thinking and no imageSize", req1.model === "gemini-3.1-flash-lite-image" && req1.aspectRatio === "16:9" && req1.thinking === "MINIMAL" && req1.imageSize === null, JSON.stringify({ ...req1, prompt: undefined }));
    check("the key came in a header, never in the URL", req1.key === true && req1.keyInUrl === false);
    const prompt = typeof req1.prompt === "string" ? req1.prompt : "";
    const leaked = [TITLE, ARTIST, ...song.lyrics].filter((w) => prompt.includes(w));
    check("the prompt carries no title, artist or lyric line", prompt.length > 0 && leaked.length === 0, leaked.join(" / "));
    check("the prompt names colours in words, not numbers", !/#[0-9a-f]{6}|OKLCH/i.test(prompt) && /16:9 landscape/.test(prompt));

    // 2. a stale expectCalls
    r = await call("POST", base, { expectCalls: 0 });
    check("a stale expectCalls answers 409 without a provider request", r.status === 409 && stub.log().length === 1, `${r.status} ${r.json?.error ?? ""}`);

    // 3. model not found -> the next id, counted once
    stub.queue("model-404");
    r = await call("POST", base, { expectCalls: 1 });
    const hops = stub.log().slice(1).map((l) => l.model);
    check("model-not-found falls back to the next model id", r.status === 200 && hops.join(",") === "gemini-3.1-flash-lite-image,gemini-nano-banana-2.1", hops.join(","));
    check("the fallback hop is not billed (calls +1 for the whole request)", r.json?.calls === 2 && r.json?.kept === 2, `calls=${r.json?.calls}`);

    // 4. a rate limit (retried once) gives the call back
    stub.queue("rate-429", "rate-429");
    r = await call("POST", base, { expectCalls: 2 });
    s = await call("GET", base);
    check("a 429 answer is refused with a clear message and the call is given back", r.status === 429 && s.json.calls === 2 && s.json.running === false, `${r.status} ${r.json?.error ?? ""} calls=${s.json.calls}`);

    // 5. no billing on the key: given back, no blind retry
    const before = stub.log().length;
    stub.queue("billing-429");
    r = await call("POST", base, { expectCalls: 2 });
    s = await call("GET", base);
    check("a key without image billing says so, not retried, call given back", r.status === 502 && /額度/.test(r.json?.error ?? "") && stub.log().length === before + 1 && s.json.calls === 2, r.json?.error);

    // 6. a 200 without an image keeps the call (billed)
    stub.queue("no-image");
    r = await call("POST", base, { expectCalls: 2 });
    s = await call("GET", base);
    check("a 200 without an image is reported and keeps the call", r.status === 502 && /沒有回傳圖片/.test(r.json?.error ?? "") && s.json.calls === 3 && s.json.kept === 2, `${r.json?.error} calls=${s.json.calls}`);

    // 6b. the song's description blocked before anything was generated: not counted, no retry advice
    stub.queue("prompt-blocked");
    const beforeBlock = stub.log().length;
    r = await call("POST", base, { expectCalls: 3 });
    s = await call("GET", base);
    check(
      "a blocked description is not counted and says pressing again will not help",
      r.status === 422 && /結果也會一樣/.test(r.json?.error ?? "") && !/可以再試|可以再按/.test(r.json?.error ?? "") && stub.log().length === beforeBlock + 1 && s.json.calls === 3 && s.json.kept === 2,
      `${r.status} ${r.json?.error} calls=${s.json.calls}`,
    );

    // 7. the third still, then the kept cap
    r = await call("POST", base, { expectCalls: 3 });
    check("the third still is kept", r.status === 200 && r.json.kept === 3 && r.json.calls === 4);
    const requests = stub.log().length;
    r = await call("POST", base, { expectCalls: 4 });
    s = await call("GET", base);
    check("a fourth kept still is refused without a provider request", r.status === 409 && /刪除一張/.test(r.json?.error ?? "") && stub.log().length === requests, r.json?.error);
    check("GET says why a press would be refused", /刪除一張/.test(s.json.blocked ?? ""), s.json.blocked);

    // 8. stageOff
    const stills = s.json.assets.filter((a) => a.origin === "ai-background");
    let p = await call("PATCH", `/api/projects/${song.id}/assets/${stills[0].id}`, { stageOff: true });
    check("PATCH stageOff takes a still off the stage", p.status === 200 && p.json.asset.stageOff === true && p.json.asset.origin === "ai-background");
    p = await call("PATCH", `/api/projects/${song.id}/assets/${stills[0].id}`, { stageOff: false });
    check("PATCH stageOff false puts it back", p.status === 200 && p.json.asset.stageOff === undefined);
    p = await call("PATCH", `/api/projects/${song.id}/assets/${stills[0].id}`, { stageOff: "yes" });
    check("a malformed stageOff is refused", p.status === 400);

    // 9. served like any asset
    const file = await fetch(`${BASE}/api/projects/${song.id}/assets/${stills[0].id}`);
    const bytes = Buffer.from(await file.arrayBuffer());
    check("the still is served as a PNG", file.status === 200 && /image\/png/.test(file.headers.get("content-type") ?? "") && bytes.subarray(1, 4).toString() === "PNG" && bytes.equals(stub.stillFor("16:9")), `${file.status} ${bytes.length} bytes`);

    // 10. delete frees a kept place; the call is never given back
    const del = await call("DELETE", `/api/projects/${song.id}/assets/${stills[1].id}`);
    s = await call("GET", base);
    check("deleting a still frees its place, calls stay", del.status === 200 && s.json.kept === 2 && s.json.calls === 4 && !s.json.blocked, JSON.stringify({ kept: s.json.kept, calls: s.json.calls, blocked: s.json.blocked }));
    r = await call("POST", base, { expectCalls: 4 });
    check("a new still takes the freed place", r.status === 200 && r.json.kept === 3 && r.json.calls === 5);

    // 11. concurrent presses: one wins, the other is refused without a second provider request
    const del2 = await call("DELETE", `/api/projects/${song.id}/assets/${r.json.created}`);
    const n = stub.log().length;
    const [a, b] = await Promise.all([call("POST", base, { expectCalls: 5 }), call("POST", base, { expectCalls: 5 })]);
    const statuses = [a.status, b.status].sort().join(",");
    check("two simultaneous presses buy one still", del2.status === 200 && statuses === "200,409" && stub.log().length === n + 1, `${statuses} requests=${stub.log().length - n}`);

    s = await call("GET", base);
    check("nothing left running", s.json.running === false && s.json.calls === 6, `calls=${s.json.calls}`);
    fs.writeFileSync(STATE_FILE, JSON.stringify({ id: song.id, kept: s.json.kept, calls: s.json.calls, still: stills[0].id }));
    console.log(`state saved to ${STATE_FILE}`);

    // 12. round 32: the band's own pictures as style references (a second song, its counts are its own)
    const refSong = await makeSong();
    const refBase = `/api/projects/${refSong.id}/ai-backgrounds`;
    const picture = fs.readFileSync(path.join(REPO, "fixtures/visuals/cover.jpg"));
    const moodForm = new FormData();
    moodForm.set("file", new Blob([picture], { type: "image/jpeg" }), "cover.jpg");
    moodForm.set("meta", JSON.stringify({ width: 600, height: 600 }));
    const mood = await fetch(`${BASE}/api/projects/${refSong.id}/moodboard`, { method: "POST", body: moodForm });
    const moodId = mood.ok ? (await mood.json()).image?.id : null;
    s = await call("GET", refBase);
    check("the server says Gemini can take reference pictures", !!moodId && s.status === 200 && s.json.references === true, `mood=${mood.status} references=${s.json?.references}`);
    let mark = stub.log().length;
    r = await call("POST", refBase, { expectCalls: 0 });
    let sent = stub.log()[mark] ?? {};
    check("without names the request is the text alone, on the cheapest model", r.status === 200 && r.json.referencesSent === 0 && sent.model === "gemini-3.1-flash-lite-image" && sent.references.length === 0 && !/References:/.test(sent.prompt), `${r.status} model=${sent.model} references=${sent.references?.length}`);
    mark = stub.log().length;
    r = await call("POST", refBase, { expectCalls: 1, references: [moodId, "not-a-picture"] });
    sent = stub.log()[mark] ?? {};
    check("a named picture goes along as inline data, to the model that handles references", r.status === 200 && r.json.referencesSent === 1 && sent.model === "gemini-nano-banana-2.1" && sent.references.length === 1 && sent.references[0].type === "image/jpeg" && sent.references[0].bytes === picture.length, `${r.status} model=${sent.model} references=${JSON.stringify(sent.references)}`);
    check("the prompt says what the picture is for and what may not be taken from it", /References: the attached image is this band's own artwork/.test(sent.prompt) && /image 1 is a mood-board picture/.test(sent.prompt) && /Do not copy or redraw/.test(sent.prompt), sent.prompt?.slice(-260));
    const withRef = r.json?.assets?.find((a) => a.id === r.json?.created);
    check("the still made with it is labelled in the library", withRef?.tags?.join(",") === "AI 生成,參考樂團素材" && withRef?.origin === "ai-background", withRef?.tags?.join(","));
    mark = stub.log().length;
    stub.queue("model-404");
    r = await call("POST", refBase, { expectCalls: 2, references: [moodId] });
    const refHops = stub.log().slice(mark).map((l) => `${l.model}:${l.references.length}`);
    check("a missing reference model falls back in the same price tier, the picture still attached", r.status === 200 && r.json.referencesSent === 1 && refHops.join(",") === "gemini-nano-banana-2.1:1,gemini-3.1-flash-lite-image:1" && r.json.calls === 3, refHops.join(","));
  } finally {
    await stub.close();
  }
}

async function phaseNoKey() {
  const state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  const base = `/api/projects/${state.id}/ai-backgrounds`;
  const s = await call("GET", base);
  check("without a key GET still answers 200", s.status === 200 && s.json.enabled === false && s.json.disabledReason === "no-key", JSON.stringify({ ...s.json, assets: undefined }));
  check("the stored stills and the counts are still there", s.json.kept === state.kept && s.json.calls === state.calls);
  const r = await call("POST", base, { expectCalls: state.calls });
  check("POST is refused without a key", r.status === 403 && /金鑰/.test(r.json?.error ?? ""), r.json?.error);
  const file = await fetch(`${BASE}/api/projects/${state.id}/assets/${state.still}`);
  const bytes = Buffer.from(await file.arrayBuffer());
  check("a stored still is served without a key", file.status === 200 && bytes.subarray(1, 4).toString() === "PNG", `${file.status}`);
  const legacy = await fetch(`${BASE}/api/projects/${state.id}/assets/${state.still}?ai-background=1`);
  await legacy.arrayBuffer();
  check("the old ?ai-background=1 URL answers the same", legacy.status === 200);
}

(async () => {
  try {
    if (PHASE === "nokey") await phaseNoKey();
    else await phaseGenerate();
  } catch (err) {
    check("run finished", false, err instanceof Error ? err.stack : String(err));
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})();
