// AI 背景圖's motion clips (round 33): the model helpers, what a clip says about itself, the Gemini
// Omni provider (start in the background, the wait-inside-the-request fallback, check), the two-step
// job with its quota and refunds, the routes, and what the asset routes do with a clip.

import { promises as fs, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as checkRoute } from "@/app/api/projects/[id]/ai-motion/check/route";
import { GET, POST } from "@/app/api/projects/[id]/ai-motion/route";
import { DELETE as deleteAsset, PATCH as patchAsset } from "@/app/api/projects/[id]/assets/[assetId]/route";
import {
  AI_BACKGROUND_TAG,
  AI_MOTION_SECONDS,
  AI_MOTION_TAG,
  isAiMotion,
  isAiStill,
  MAX_AI_MOTION_BYTES,
  MAX_AI_MOTION_CALLS,
  motionClipOf,
  stageMotionOf,
  withoutMotion,
  type AiMotionResponse,
} from "@/lib/ai-background";
import { stageAssets } from "@/lib/asset-scope";
import { coerceAssets } from "@/lib/assets";
import { aiStills } from "@/lib/console/ai-backgrounds";
import { backgroundsKey, MOTION_LOOP_SEAM_SECONDS, MOTION_SEAM_SECONDS, motionDuration, motionSeam, motionTime } from "@/lib/stage/media/background";
import type { Asset, Project } from "@/lib/types";
import { generateOneBackground } from "./ai-background-job";
import { AiBackgroundError, type BackgroundProvider } from "./ai-background-provider";
import { keptBackgrounds } from "./ai-background-state";
import { checkMotion, CHECK_LEASE_MS, MOTION_GIVE_UP_MS, motionShapeOf, START_LEASE_MS, startMotion } from "./ai-motion-job";
import { DEFAULT_MOTION_MODELS, LOOP_SENTENCE, motionModels, motionProvider, motionResolution, MotionRetryError, type GeneratedClip, type MotionProvider } from "./ai-motion-provider";
import { readMotionState, restoreMotionState, writeMotionState } from "./ai-motion-state";
import { clipInfo } from "./clip-info";
import { motionPrompt } from "./designer/motion-prompt";
import { offlineDesign } from "./designer/offline";
import { auditInput, auditSong } from "./designer/testing/audit-songs";
import { assetPath, assetsDir, createProject, getProject, updateProject } from "./storage";
import { setStoresForTesting } from "./store";
import { createBlobFileStore } from "./store/blob-files";
import { createSqlDocumentStore } from "./store/sql-docs";
import { createFakeBlob } from "./store/testing/fake-blob";
import { createTestDatabase } from "./store/testing/pglite";
import { encodePng } from "./thumb";

const KEY = "AIzaMOTION-TEST-KEY-0123456789";
const FIXTURES = path.join(process.cwd(), "fixtures", "visuals");
const MP4 = new Uint8Array(readFileSync(path.join(FIXTURES, "motion.mp4")));
const MP4_TAIL = new Uint8Array(readFileSync(path.join(FIXTURES, "motion-tail.mp4")));
const WEBM = new Uint8Array(readFileSync(path.join(FIXTURES, "motion.webm")));
const STILL_PNG = encodePng(1376, 768, new Uint8Array(1376 * 768 * 3).fill(40));
const input = auditInput(auditSong("citypop"));
const plan = offlineDesign(input);

let root: string | undefined;
let logs: string[];

beforeEach(() => {
  logs = [];
  for (const level of ["error", "warn", "info", "log"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  setStoresForTesting(null);
  if (root) await fs.rm(root, { recursive: true, force: true });
  root = undefined;
  for (const line of logs) {
    expect(line).not.toContain(KEY);
    expect(line).not.toContain("Animate this image");
  }
});

async function makeSong(cloudAudio?: { url: string; pathname: string }): Promise<Project> {
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("LIVELYRICS_PASSWORD", "");
  let audio: Parameters<typeof createProject>[0]["audio"];
  if (cloudAudio) audio = { blob: cloudAudio, ext: "wav" };
  else {
    root = await fs.mkdtemp(path.join(tmpdir(), "livelyrics-motion-"));
    vi.stubEnv("LIVELYRICS_DATA_DIR", root);
    vi.stubEnv("LIVELYRICS_STORAGE", "local");
    const tempPath = path.join(root, "audio.part");
    await fs.writeFile(tempPath, "mock audio");
    audio = { tempPath, ext: "wav" };
  }
  const project = await createProject({ meta: input.meta, analysis: input.analysis, audio });
  return updateProject(project.id, (p) => {
    p.plan = plan;
    p.status = "ready";
  });
}

const stillProvider: BackgroundProvider = { name: "gemini", generate: async () => ({ bytes: STILL_PNG, fileName: "stage.png", width: 1376, height: 768, model: "stub-image" }) };

/** A song with `count` generated stills; answers their ids in order. */
async function songWithStills(count = 1, cloudAudio?: { url: string; pathname: string }): Promise<{ id: string; stills: string[] }> {
  const project = await makeSong(cloudAudio);
  const stills: string[] = [];
  for (let i = 0; i < count; i++) stills.push((await generateOneBackground(project.id, i, stillProvider)).created);
  return { id: project.id, stills };
}

const clip = (bytes: Uint8Array = MP4, over: Partial<GeneratedClip> = {}): GeneratedClip => ({ bytes, fileName: "motion.mp4", width: 640, height: 360, duration: 4, model: "stub-video", ...over });

/** A provider whose answers the test scripts. */
function fakeProvider(over: Partial<MotionProvider> = {}): MotionProvider & { start: ReturnType<typeof vi.fn>; check: ReturnType<typeof vi.fn> } {
  return {
    name: "gemini",
    start: vi.fn(async () => ({ kind: "pending" as const, interaction: "v1_abc", model: "stub-video", loop: false })),
    check: vi.fn(async () => ({ kind: "done" as const, clip: clip() })),
    ...over,
  } as MotionProvider & { start: ReturnType<typeof vi.fn>; check: ReturnType<typeof vi.fn> };
}

const stored = async (id: string) => (await getProject(id))!;
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const assetCtx = (id: string, assetId: string) => ({ params: Promise.resolve({ id, assetId }) });
type Answer = AiMotionResponse & { error?: string };
const get = async (id: string) => {
  const res = await GET(new Request(`http://localhost/api/projects/${id}/ai-motion`), ctx(id));
  return { status: res.status, body: (await res.json()) as Answer };
};
const post = async (id: string, body: unknown, headers: Record<string, string> = {}) => {
  const res = await POST(
    new Request(`http://localhost/api/projects/${id}/ai-motion`, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers }, body: JSON.stringify(body) }),
    ctx(id),
  );
  return { status: res.status, body: (await res.json()) as Answer };
};
const check = async (id: string, headers: Record<string, string> = {}) => {
  const res = await checkRoute(new Request(`http://localhost/api/projects/${id}/ai-motion/check`, { method: "POST", headers: { "sec-fetch-site": "same-origin", ...headers } }), ctx(id));
  return { status: res.status, body: (await res.json()) as Answer };
};

/** The provider's network: a queue of answers (global fetch, as the routes use it). */
function stubNetwork(...answers: Array<Response | (() => Response | Promise<Response>)>) {
  const queue = [...answers];
  const network = vi.fn<(url: string | URL | Request, init?: RequestInit) => Promise<Response>>(async () => {
    const next = queue.shift();
    if (!next) throw new Error("unexpected provider request");
    return typeof next === "function" ? next() : next;
  });
  vi.stubGlobal("fetch", network);
  return network;
}

const running = (id = "v1_abc") => Response.json({ id, status: "in_progress", model: "gemini-omni-1.2-flash" });
const completed = (bytes: Uint8Array = MP4, id = "v1_abc") =>
  Response.json({ id, status: "completed", steps: [{ type: "thought" }, { type: "model_output", content: [{ type: "video", mime_type: "video/mp4", data: Buffer.from(bytes).toString("base64") }] }], usage: { total_output_tokens: 46080 } });
const geminiError = (status: number, code: string, message: string) => Response.json({ error: { code: status, status: code, message } }, { status });
const bodyOf = (network: ReturnType<typeof stubNetwork>, call = 0) => JSON.parse(String(network.mock.calls[call][1]?.body));

// ---------------------------------------------------------------------------

describe("motion clips in the shared model", () => {
  const still: Asset = { id: "aaaaaaaaaa01", kind: "image", name: "AI 背景圖 1", mimeType: "image/png", file: "aaaaaaaaaa01.png", width: 1376, height: 768, bytes: 10, createdAt: "2026-12-01T00:00:00.000Z", origin: "ai-background" };
  const motion: Asset = { id: "aaaaaaaaaa02", kind: "video", name: "AI 背景圖 1（動態）", mimeType: "video/mp4", file: "aaaaaaaaaa02.mp4", width: 1280, height: 720, bytes: 10, duration: 8, createdAt: "2026-12-01T00:00:00.000Z", origin: "ai-background", motionOf: "aaaaaaaaaa01" };
  const upload: Asset = { id: "aaaaaaaaaa03", kind: "video", name: "MV", mimeType: "video/mp4", file: "aaaaaaaaaa03.mp4", width: 1280, height: 720, bytes: 10, duration: 30, createdAt: "2026-12-01T00:00:00.000Z" };

  it("tells a clip from its still, and neither is band material", () => {
    expect([isAiStill(still), isAiMotion(still)]).toEqual([true, false]);
    expect([isAiStill(motion), isAiMotion(motion)]).toEqual([false, true]);
    expect([isAiStill(upload), isAiMotion(upload)]).toEqual([false, false]);
    const assets = [still, motion, upload];
    expect(aiStills(assets).map((a) => a.id)).toEqual([still.id]);
    expect(keptBackgrounds({ assets })).toBe(1);
    expect(stageAssets({ assets, bandAssets: [] }).map((a) => a.id)).toEqual([upload.id]);
    expect(withoutMotion({ assets }).assets.map((a) => a.id)).toEqual([still.id, upload.id]);
    expect(motionClipOf(assets, still.id)?.id).toBe(motion.id);
    expect(motionClipOf(assets, "other")).toBeNull();
  });

  it("the stage takes a clip only while it is switched on", () => {
    expect(stageMotionOf([still, motion], still.id)?.id).toBe(motion.id);
    expect(stageMotionOf([still, { ...motion, stageOff: true }], still.id)).toBeNull();
    expect(stageMotionOf([still, { ...motion, mimeType: "image/png" }], still.id)).toBeNull();
  });

  it("a clip does not change which stills the stage holds", () => {
    const a = { assets: [still] } as unknown as Project;
    const b = { assets: [still, motion] } as unknown as Project;
    expect(backgroundsKey(b)).toBe(backgroundsKey(a));
  });

  it("only a server-made video keeps motionOf when a stored list is read", () => {
    const read = coerceAssets([motion, { ...upload, motionOf: still.id }, { ...still, motionOf: still.id }]);
    expect(read.map((a) => a.motionOf)).toEqual([still.id, undefined, undefined]);
    // round 37: the same for the loop marker (a clip's own, and only `true`)
    const loops = coerceAssets([{ ...motion, motionLoop: true }, { ...upload, motionLoop: true }, { ...still, motionLoop: true }]);
    expect(loops.map((a) => a.motionLoop)).toEqual([true, undefined, undefined]);
    expect(coerceAssets([{ ...motion, motionLoop: "yes" }])[0].motionLoop).toBeUndefined();
  });

  it("round 37: a clip that ends on its still gets the short dissolve, an open-ended clip the long one", () => {
    // at the loop point both are the still itself
    expect(motionSeam(0, 8, true)).toBe(1);
    expect(motionSeam(8, 8, true)).toBe(1);
    // a looping clip is all clip sooner after the loop point, and stays so until later before the next
    expect(motionSeam(MOTION_LOOP_SEAM_SECONDS, 8, true)).toBe(0);
    expect(motionSeam(MOTION_LOOP_SEAM_SECONDS, 8, false)).toBeGreaterThan(0);
    expect(motionSeam(8 - MOTION_LOOP_SEAM_SECONDS, 8, true)).toBe(0);
    for (const t of [0.05, 0.1, 0.2]) expect(motionSeam(t, 8, true)).toBeLessThan(motionSeam(t, 8, false));
    // never longer than a quarter of a very short clip, and the default is the open-ended clip's
    expect(motionSeam(0.1, 0.4, true)).toBe(0);
    expect(motionSeam(0.3, 8)).toBe(motionSeam(0.3, 8, false));
    expect(MOTION_LOOP_SEAM_SECONDS).toBeLessThan(MOTION_SEAM_SECONDS);
  });

  it("loops on a clock and dissolves to the still around the loop point", () => {
    expect(motionTime(0, 8)).toBe(0);
    expect(motionTime(9.5, 8)).toBeCloseTo(1.5);
    expect(motionTime(-1, 8)).toBeCloseTo(7);
    expect(motionTime(5, 0)).toBe(0);
    // the still alone at the loop point, the clip alone away from it
    expect(motionSeam(0, 8)).toBe(1);
    expect(motionSeam(8, 8)).toBe(1);
    expect(motionSeam(4, 8)).toBe(0);
    expect(motionSeam(MOTION_SEAM_SECONDS, 8)).toBe(0);
    expect(motionSeam(8 - MOTION_SEAM_SECONDS, 8)).toBe(0);
    const near = motionSeam(MOTION_SEAM_SECONDS / 2, 8);
    expect(near).toBeGreaterThan(0);
    expect(near).toBeLessThan(1);
    // symmetric around the loop point, and never a jump between neighbouring frames
    expect(motionSeam(8 - MOTION_SEAM_SECONDS / 2, 8)).toBeCloseTo(near);
    let worst = 0;
    for (let t = 0; t < 8; t += 1 / 60) worst = Math.max(worst, Math.abs(motionSeam(t + 1 / 60, 8) - motionSeam(t, 8)));
    expect(worst).toBeLessThan(0.08);
    // a clip of unknown length shows its still
    expect(motionSeam(1, 0)).toBe(1);
  });

  it("uses the length the player measured, then the record's", () => {
    expect(motionDuration({ duration: 8 }, 7.96)).toBe(7.96);
    expect(motionDuration({ duration: 8 }, null)).toBe(8);
    expect(motionDuration({ duration: 8 }, Number.NaN)).toBe(8);
    expect(motionDuration({}, undefined)).toBe(0);
  });
});

describe("what a clip says about itself", () => {
  it("reads the length and the frame size of an MP4, wherever its header sits", () => {
    expect(clipInfo(MP4, "mp4")).toEqual({ duration: 4, width: 640, height: 360 });
    expect(clipInfo(MP4_TAIL, "mp4")).toEqual({ duration: 4, width: 640, height: 360 });
  });

  it("answers nothing for a WebM or bytes it cannot follow", () => {
    expect(clipInfo(WEBM, "webm")).toEqual({});
    expect(clipInfo(MP4.subarray(0, 30), "mp4")).toEqual({});
    expect(clipInfo(new Uint8Array(64).fill(255), "mp4")).toEqual({});
    expect(clipInfo(new Uint8Array(0), "mp4")).toEqual({});
  });
});

describe("motion prompt", () => {
  it("keeps the still's picture, locks the camera, forbids flashes and asks for a loop", () => {
    const text = motionPrompt(0, "landscape");
    for (const phrase of ["Keep exactly this picture", "camera is locked off", "no flashes", "repeat without a visible jump", "No text", "no people"]) expect(text).toContain(phrase);
    expect(text).toContain("the centre and the lower third");
    expect(motionPrompt(0, "portrait")).toContain("the lower half");
    expect(motionPrompt(0, "landscape")).toBe(text);
  });

  it("round 37: for a loop it says the last frame is the same picture; round 36: a plate's words-zone is calm, not empty", () => {
    const loop = motionPrompt(0, "landscape", { loop: true });
    expect(loop).toContain("It is a perfect loop: the last frame is this same picture again");
    expect(loop).not.toContain("End very close to where it starts");
    for (const phrase of ["Keep exactly this picture", "camera is locked off", "no flashes", "No text", "no people"]) expect(loop).toContain(phrase);
    // Google warns against control strings in the text
    expect(loop).not.toMatch(/<(FIRST|LAST)_FRAME>/i);
    expect(motionPrompt(0, "landscape", {})).toBe(motionPrompt(0, "landscape"));
    const plate = motionPrompt(1, "portrait", { plate: true, loop: true });
    expect(plate).toContain("The calm, darker part of the picture (the lower half of the frame) stays calm");
    expect(plate).not.toContain("near-black");
  });

  it("moves more for the later stills, and clamps an index out of range", () => {
    const [calm, building, peak] = [0, 1, 2].map((i) => motionPrompt(i, "landscape"));
    expect(new Set([calm, building, peak]).size).toBe(3);
    expect(calm).toContain("Barely moving");
    expect(peak).toContain("Fuller");
    expect(motionPrompt(9, "landscape")).toBe(peak);
    expect(motionPrompt(Number.NaN, "landscape")).toBe(calm);
  });
});

describe("motion state", () => {
  const project = () => ({ assets: [] }) as unknown as Project;

  it("restores calls, the pending clip and the last failure; drops what is malformed", () => {
    const p = project();
    restoreMotionState(p, { calls: 2, pending: { id: "p1", still: "s1", startedAt: 1000, interaction: "v1_x", model: "m", lease: { id: "l1", until: 2000 } }, failed: { still: "s0", message: "沒有完成", at: "2026-12-01T00:00:00.000Z" } });
    expect(readMotionState(p)).toEqual({ calls: 2, pending: { id: "p1", still: "s1", startedAt: 1000, interaction: "v1_x", model: "m", lease: { id: "l1", until: 2000 } }, failed: { still: "s0", message: "沒有完成", at: "2026-12-01T00:00:00.000Z" } });
    const q = project();
    restoreMotionState(q, { calls: -3, pending: { id: "p1" }, failed: { still: 5 } });
    expect(readMotionState(q)).toEqual({ calls: 0 });
    const r = project();
    restoreMotionState(r, "nonsense");
    expect(readMotionState(r)).toEqual({ calls: 0 });
  });

  it("stores nothing for a song that never made a clip", () => {
    const p = project();
    writeMotionState(p, { calls: 0 });
    expect("aiMotion" in p).toBe(false);
    writeMotionState(p, { calls: 1 });
    expect((p as unknown as { aiMotion: unknown }).aiMotion).toEqual({ calls: 1 });
  });
});

// ---------------------------------------------------------------------------

describe("motion provider: configuration", () => {
  it("exists only with a Gemini key", () => {
    expect(motionProvider({})).toBeNull();
    expect(motionProvider({ OPENAI_API_KEY: "sk-test" })).toBeNull();
    expect(motionProvider({ GEMINI_API_KEY: KEY })?.name).toBe("gemini");
  });

  it("tries a named model first and ignores what is not a model id or a known size", () => {
    expect(motionModels({})).toEqual([...DEFAULT_MOTION_MODELS]);
    expect(motionModels({ GEMINI_VIDEO_MODEL: "gemini-omni-2-flash" })).toEqual(["gemini-omni-2-flash", ...DEFAULT_MOTION_MODELS]);
    expect(motionModels({ GEMINI_VIDEO_MODEL: "not a model!" })).toEqual([...DEFAULT_MOTION_MODELS]);
    expect(motionResolution({})).toBe("720p");
    expect(motionResolution({ AI_MOTION_RESOLUTION: " 360P " })).toBe("360p");
    expect(motionResolution({ AI_MOTION_RESOLUTION: "4k" })).toBe("720p");
  });
});

describe("motion provider: starting a clip", () => {
  const request = { prompt: motionPrompt(0, "landscape"), shape: "landscape" as const, image: { mediaType: "image/png", data: "AAAA" } };
  const provider = (network: ReturnType<typeof stubNetwork>, env: Record<string, string> = {}, options = {}) => motionProvider({ GEMINI_API_KEY: KEY, ...env }, network as unknown as (input: string, init: RequestInit) => Promise<Response>, options)!;

  it("round 37: for a loop the still is both the first and the last frame, with Google's own sentence in the prompt", async () => {
    const network = stubNetwork(running("v1_loop"));
    const started = await provider(network).start({ ...request, loop: true });
    expect(started).toEqual({ kind: "pending", interaction: "v1_loop", model: "gemini-omni-1.2-flash", loop: true });
    const body = bodyOf(network);
    expect(body.input).toEqual([
      { type: "image", data: "AAAA", mime_type: "image/png" },
      { type: "image", data: "AAAA", mime_type: "image/png" },
      { type: "text", text: `${request.prompt} ${LOOP_SENTENCE}` },
    ]);
    // the task that reads a second image as the ending frame, and a length inside its 3 to 10 seconds
    expect(body.generation_config).toEqual({ video_config: { task: "image_to_video" } });
    expect(Number.parseInt(body.response_format.duration, 10)).toBeGreaterThanOrEqual(3);
    expect(Number.parseInt(body.response_format.duration, 10)).toBeLessThanOrEqual(10);
    // without `loop` the request is round 33's
    const plain = stubNetwork(running());
    await provider(plain).start(request);
    expect(bodyOf(plain).input).toHaveLength(2);
    expect(bodyOf(plain).input[1].text).toBe(request.prompt);
  });

  it("round 37: a model that refuses the two frames is asked once with the first frame alone, unbilled", async () => {
    const network = stubNetwork(geminiError(400, "INVALID_ARGUMENT", "Request contains an invalid argument."), running("v1_open"));
    const started = await provider(network).start({ ...request, loop: true });
    expect(started).toEqual({ kind: "pending", interaction: "v1_open", model: "gemini-omni-1.2-flash", loop: false });
    expect(network).toHaveBeenCalledTimes(2);
    expect(bodyOf(network, 0).input).toHaveLength(3);
    expect(bodyOf(network, 1).input).toEqual([
      { type: "image", data: "AAAA", mime_type: "image/png" },
      { type: "text", text: request.prompt },
    ]);
    // refused again: the same unbilled failure as before, after exactly two requests
    const twice = stubNetwork(geminiError(400, "INVALID_ARGUMENT", "Request contains an invalid argument."), geminiError(400, "INVALID_ARGUMENT", "Request contains an invalid argument."));
    await expect(provider(twice).start({ ...request, loop: true })).rejects.toMatchObject({ billed: false });
    expect(twice).toHaveBeenCalledTimes(2);
    // a refusal that is not about the request's shape is not retried: a bad key stays a bad key
    const key = stubNetwork(geminiError(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key."));
    await expect(provider(key).start({ ...request, loop: true })).rejects.toMatchObject({ billed: false });
    expect(key).toHaveBeenCalledTimes(1);
    // a clip made inside the request (no background) keeps the answer's `loop`
    const waited = stubNetwork(geminiError(400, "INVALID_ARGUMENT", "Background execution is not supported for this model."), completed(MP4));
    expect(await provider(waited).start({ ...request, loop: true })).toMatchObject({ kind: "done", loop: true });
    expect(bodyOf(waited, 1).input).toHaveLength(3);
    expect(bodyOf(waited, 1).background).toBeUndefined();
  });

  it("posts the still and the prompt to the Interactions API in the background, with the key in a header", async () => {
    const network = stubNetwork(running("v1_job"));
    const started = await provider(network).start(request);
    expect(started).toEqual({ kind: "pending", interaction: "v1_job", model: "gemini-omni-1.2-flash", loop: false });
    const [url, init] = network.mock.calls[0];
    expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(String(url)).not.toContain(KEY);
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(KEY);
    expect(bodyOf(network)).toEqual({
      model: "gemini-omni-1.2-flash",
      input: [
        { type: "image", data: "AAAA", mime_type: "image/png" },
        { type: "text", text: request.prompt },
      ],
      generation_config: { video_config: { task: "image_to_video" } },
      response_format: { type: "video", aspect_ratio: "16:9", resolution: "720p", duration: `${AI_MOTION_SECONDS}s` },
      background: true,
    });
  });

  it("asks for a 9:16 clip for a portrait canvas, and the cheaper size when configured", async () => {
    const network = stubNetwork(running());
    await provider(network, { AI_MOTION_RESOLUTION: "360p" }).start({ ...request, shape: "portrait" });
    expect(bodyOf(network).response_format).toMatchObject({ aspect_ratio: "9:16", resolution: "360p" });
  });

  it("waits for the clip inside the request when the model refuses background execution, and stops asking for it", async () => {
    const network = stubNetwork(geminiError(400, "INVALID_ARGUMENT", "Background execution is not supported for this model."), completed(MP4), completed(MP4));
    const p = provider(network);
    const started = await p.start(request);
    expect(started.kind).toBe("done");
    if (started.kind === "done") expect(started.clip).toMatchObject({ fileName: "motion.mp4", width: 640, height: 360, duration: 4, model: "gemini-omni-1.2-flash" });
    expect(bodyOf(network, 0).background).toBe(true);
    expect("background" in bodyOf(network, 1)).toBe(false);
    await p.start(request);
    expect(network).toHaveBeenCalledTimes(3);
    expect("background" in bodyOf(network, 2)).toBe(false);
  });

  it("moves to the next model when one does not exist; none found is not counted", async () => {
    const network = stubNetwork(geminiError(404, "NOT_FOUND", "models/gemini-omni-9 is not found"), running());
    const started = await provider(network, { GEMINI_VIDEO_MODEL: "gemini-omni-9" }).start(request);
    expect(started).toMatchObject({ kind: "pending", model: "gemini-omni-1.2-flash" });
    const none = stubNetwork(geminiError(404, "NOT_FOUND", "models/gemini-omni-1.2-flash is not found"));
    const err = await provider(none).start(request).catch((e) => e);
    expect(err).toBeInstanceOf(AiBackgroundError);
    expect(err).toMatchObject({ status: 502, billed: false });
    expect(err.message).toContain("找不到可用的影片模型");
    expect(err.message).toContain("不計入");
  });

  it("a refusal before anything was made is not counted, and says why in plain words", async () => {
    const cases: Array<[Response, number, string]> = [
      [geminiError(429, "RESOURCE_EXHAUSTED", "Resource has been exhausted (e.g. check quota)."), 429, "請求太多"],
      [geminiError(400, "INVALID_ARGUMENT", "API key not valid. Please pass a valid API key."), 502, "金鑰無效"],
      [geminiError(503, "UNAVAILABLE", "The model is overloaded."), 503, "暫時忙碌"],
    ];
    for (const [response, status, words] of cases) {
      const err = await provider(stubNetwork(response)).start(request).catch((e) => e);
      expect(err).toMatchObject({ status, billed: false });
      expect(err.message).toContain(words);
      expect(err.message).toContain("不計入");
    }
  });

  it("an interaction that ended without a clip is not counted; one whose clip cannot be used is", async () => {
    const failed = Response.json({ id: "v1_x", status: "failed", errors: [{ code: "SAFETY", message: "The request was blocked by the safety policy." }] });
    const blocked = await provider(stubNetwork(failed)).start(request).catch((e) => e);
    expect(blocked).toMatchObject({ status: 422, billed: false });
    expect(blocked.message).toContain("內容安全審查");
    const notVideo = await provider(stubNetwork(completed(STILL_PNG))).start(request).catch((e) => e);
    expect(notVideo).toMatchObject({ status: 502, billed: true });
    expect(notVideo.message).toContain("已計入");
    const empty = await provider(stubNetwork(Response.json({ id: "v1_x", status: "completed", steps: [] }))).start(request).catch((e) => e);
    expect(empty).toMatchObject({ billed: true });
  });

  it("a request that timed out or broke after it left is counted; one that never connected is not", async () => {
    const slow = stubNetwork(() => new Promise<Response>((_, reject) => setTimeout(() => reject(Object.assign(new Error("aborted"), { name: "TimeoutError" })), 20)));
    const timeout = await provider(slow, {}, { startTimeoutMs: 5 }).start(request).catch((e) => e);
    expect(timeout).toMatchObject({ status: 504, billed: true });
    const refused = stubNetwork(() => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } })));
    expect(await provider(refused).start(request).catch((e) => e)).toMatchObject({ status: 502, billed: false });
    const reset = stubNetwork(() => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } })));
    expect(await provider(reset).start(request).catch((e) => e)).toMatchObject({ status: 502, billed: true });
  });

  it("refuses a key a header cannot carry before any request", async () => {
    const network = stubNetwork();
    const p = motionProvider({ GEMINI_API_KEY: "AIza bad key" }, network as unknown as (input: string, init: RequestInit) => Promise<Response>)!;
    await expect(p.start(request)).rejects.toMatchObject({ status: 503, billed: false });
    expect(network).not.toHaveBeenCalled();
  });
});

describe("motion provider: fetching a clip", () => {
  const provider = (network: ReturnType<typeof stubNetwork>, env: Record<string, string> = {}) => motionProvider({ GEMINI_API_KEY: KEY, ...env }, network as unknown as (input: string, init: RequestInit) => Promise<Response>)!;

  it("reads the interaction by id: still running, then the clip", async () => {
    const network = stubNetwork(running(), completed(WEBM));
    const p = provider(network);
    expect(await p.check("v1_abc", "gemini-omni-1.2-flash", "landscape")).toEqual({ kind: "pending" });
    const done = await p.check("v1_abc", "gemini-omni-1.2-flash", "portrait");
    expect(done.kind).toBe("done");
    // a WebM says nothing about itself: the numbers asked for, in the canvas's orientation
    if (done.kind === "done") expect(done.clip).toMatchObject({ fileName: "motion.webm", width: 720, height: 1280, duration: AI_MOTION_SECONDS });
    const [url, init] = network.mock.calls[0];
    expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/interactions/v1_abc");
    expect(init?.method).toBe("GET");
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(KEY);
  });

  it("an interaction that failed, was cancelled or was blocked gives the call back", async () => {
    for (const body of [{ status: "failed", errors: [{ code: "INTERNAL", message: "boom" }] }, { status: "cancelled" }, { status: "incomplete" }]) {
      const result = await provider(stubNetwork(Response.json({ id: "v1_abc", ...body }))).check("v1_abc", "m", "landscape");
      expect(result).toMatchObject({ kind: "failed", billed: false });
    }
  });

  it("a finished interaction whose clip cannot be used, or that is gone, keeps the call", async () => {
    const bad = await provider(stubNetwork(completed(STILL_PNG))).check("v1_abc", "m", "landscape");
    expect(bad).toMatchObject({ kind: "failed", billed: true });
    const gone = await provider(stubNetwork(geminiError(404, "NOT_FOUND", "Interaction not found."))).check("v1_abc", "m", "landscape");
    expect(gone).toMatchObject({ kind: "failed", billed: true });
    if (gone.kind === "failed") expect(gone.message).toContain("找不到這次生成的紀錄");
    const noKey = await provider(stubNetwork(geminiError(403, "PERMISSION_DENIED", "denied"))).check("v1_abc", "m", "landscape");
    expect(noKey).toMatchObject({ kind: "failed", billed: true });
    const oddId = await provider(stubNetwork()).check("../../etc", "m", "landscape");
    expect(oddId).toMatchObject({ kind: "failed", billed: true });
  });

  it("a server that cannot be asked right now is asked again later", async () => {
    await expect(provider(stubNetwork(geminiError(503, "UNAVAILABLE", "busy"))).check("v1_abc", "m", "landscape")).rejects.toBeInstanceOf(MotionRetryError);
    await expect(provider(stubNetwork(geminiError(429, "RESOURCE_EXHAUSTED", "slow down"))).check("v1_abc", "m", "landscape")).rejects.toBeInstanceOf(MotionRetryError);
    await expect(provider(stubNetwork(() => Promise.reject(new TypeError("fetch failed")))).check("v1_abc", "m", "landscape")).rejects.toBeInstanceOf(MotionRetryError);
    await expect(provider(stubNetwork(new Response("<html>gateway</html>", { status: 200 }))).check("v1_abc", "m", "landscape")).rejects.toBeInstanceOf(MotionRetryError);
  });

  it("downloads a clip given by address from the API's own host with the key in a header, and from nowhere else", async () => {
    const withUri = (uri: string) => Response.json({ id: "v1_abc", status: "completed", steps: [{ type: "model_output", content: [{ type: "video", mime_type: "video/mp4", uri }] }] });
    const network = stubNetwork(withUri("https://generativelanguage.googleapis.com/v1beta/files/abc:download?alt=media&key=leaked"), new Response(Buffer.from(MP4), { status: 200, headers: { "content-type": "video/mp4" } }));
    const done = await provider(network).check("v1_abc", "m", "landscape");
    expect(done).toMatchObject({ kind: "done", clip: { width: 640, height: 360, duration: 4 } });
    const [url, init] = network.mock.calls[1];
    expect(String(url)).toBe("https://generativelanguage.googleapis.com/v1beta/files/abc:download?alt=media");
    expect((init?.headers as Record<string, string>)["x-goog-api-key"]).toBe(KEY);
    const elsewhere = stubNetwork(withUri("https://example.com/clip.mp4"));
    expect(await provider(elsewhere).check("v1_abc", "m", "landscape")).toMatchObject({ kind: "failed", billed: true });
    expect(elsewhere).toHaveBeenCalledTimes(1);
  });

  it("refuses a clip larger than the limit", async () => {
    const huge = new Uint8Array(MAX_AI_MOTION_BYTES + 1);
    huge.set(MP4.subarray(0, 64));
    const withUri = Response.json({ id: "v1_abc", status: "completed", steps: [{ type: "model_output", content: [{ type: "video", uri: "https://generativelanguage.googleapis.com/v1beta/files/big:download" }] }] });
    const result = await provider(stubNetwork(withUri, new Response(Buffer.from(huge), { status: 200 }))).check("v1_abc", "m", "landscape");
    expect(result).toMatchObject({ kind: "failed", billed: true });
  });
});

// ---------------------------------------------------------------------------

describe("motion job: start, then check", () => {
  it("counts the call, remembers the interaction and stores the clip as the motion of its still", async () => {
    const { id, stills } = await songWithStills(2);
    const provider = fakeProvider();
    const started = await startMotion(id, { still: stills[1], expectCalls: 0 }, provider);
    expect(started.created).toBeUndefined();
    expect(readMotionState(started.project)).toMatchObject({ calls: 1, pending: { still: stills[1], interaction: "v1_abc", model: "stub-video" } });
    expect(readMotionState(started.project).pending?.lease).toBeUndefined();
    // the still's own bytes and the prompt for its place in the song went out, nothing about the song
    const sent = provider.start.mock.calls[0][0];
    expect(sent.shape).toBe("landscape");
    expect(sent.image).toEqual({ mediaType: "image/png", data: Buffer.from(STILL_PNG).toString("base64") });
    expect(sent.prompt).toBe(motionPrompt(1, "landscape", { loop: true, plate: false }));
    for (const word of [input.meta.title, input.meta.artist]) if (word) expect(sent.prompt).not.toContain(word);

    const done = await checkMotion(id, provider);
    expect(provider.check).toHaveBeenCalledWith("v1_abc", "stub-video", "landscape");
    const asset = done.project.assets.find((a) => a.id === done.created)!;
    expect(asset).toMatchObject({ kind: "video", origin: "ai-background", motionOf: stills[1], mimeType: "video/mp4", width: 640, height: 360, duration: 4, tags: [AI_BACKGROUND_TAG, AI_MOTION_TAG], name: "AI 背景圖 2（動態）" });
    expect(new Uint8Array(await fs.readFile(assetPath(id, asset)))).toEqual(MP4);
    expect(readMotionState(done.project)).toEqual({ calls: 1 });
    // still two stills, and nothing new for the designer or the section picker
    expect(keptBackgrounds(done.project)).toBe(2);
    expect(stageAssets(done.project)).toEqual([]);
    expect(stageMotionOf(done.project.assets, stills[1])?.id).toBe(asset.id);
    expect(logs.some((l) => new RegExp(`ai-motion job project=${id} outcome=saved model=stub-video calls=1`).test(l))).toBe(true);
  });

  it("a clip still being made changes nothing; a server that cannot be asked keeps it pending", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider({ check: vi.fn().mockResolvedValueOnce({ kind: "pending" }).mockRejectedValueOnce(new MotionRetryError("busy")).mockResolvedValueOnce({ kind: "done", clip: clip() }) });
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    for (let i = 0; i < 2; i++) {
      const waiting = await checkMotion(id, provider);
      expect(waiting.created).toBeUndefined();
      expect(readMotionState(waiting.project)).toMatchObject({ calls: 1, pending: { still: stills[0], interaction: "v1_abc" } });
      expect(readMotionState(waiting.project).pending?.lease).toBeUndefined();
    }
    expect((await checkMotion(id, provider)).created).toEqual(expect.any(String));
  });

  it("round 37: asks for a seamless loop, and the saved clip says whether it is one", async () => {
    const { id, stills } = await songWithStills(3);
    // the provider accepted the still as both ends of the clip: the pending record and the asset carry it
    const looping = fakeProvider({ start: vi.fn(async () => ({ kind: "pending" as const, interaction: "v1_loop", model: "stub-video", loop: true })) });
    const started = await startMotion(id, { still: stills[0], expectCalls: 0 }, looping);
    const sent = looping.start.mock.calls[0][0] as { loop?: boolean; prompt: string };
    expect(sent.loop).toBe(true);
    expect(sent.prompt).toContain("It is a perfect loop");
    expect(readMotionState(started.project).pending).toMatchObject({ interaction: "v1_loop", loop: true });
    const done = await checkMotion(id, looping);
    expect(done.project.assets.find((a) => a.id === done.created)).toMatchObject({ motionOf: stills[0], motionLoop: true });
    // the provider fell back to the single first frame: an open-ended clip, as in round 33
    const open = fakeProvider();
    await startMotion(id, { still: stills[1], expectCalls: 1 }, open);
    expect(readMotionState((await getProject(id))!).pending?.loop).toBeUndefined();
    const plain = await checkMotion(id, open);
    expect(plain.project.assets.find((a) => a.id === plain.created)?.motionLoop).toBeUndefined();
    // a clip made inside the start request says so too
    const waited = fakeProvider({ start: vi.fn(async () => ({ kind: "done" as const, clip: clip(), loop: true })) });
    const now = await startMotion(id, { still: stills[2], expectCalls: 2 }, waited);
    expect(now.project.assets.find((a) => a.id === now.created)?.motionLoop).toBe(true);
  });

  it("stores the clip at once when the provider had to wait for it inside the start", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider({ start: vi.fn(async () => ({ kind: "done" as const, clip: clip(WEBM, { fileName: "motion.webm", width: 1280, height: 720, duration: 8 }), loop: false })) });
    const result = await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    const asset = result.project.assets.find((a) => a.id === result.created)!;
    expect(asset).toMatchObject({ mimeType: "video/webm", motionOf: stills[0], duration: 8 });
    expect(readMotionState(result.project)).toEqual({ calls: 1 });
    expect(provider.check).not.toHaveBeenCalled();
  });

  it("a second clip of the same still replaces the first and removes its file", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider();
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    const first = await checkMotion(id, provider);
    const old = first.project.assets.find((a) => a.id === first.created)!;
    await startMotion(id, { still: stills[0], expectCalls: 1 }, provider);
    // the old clip keeps playing until the new one has arrived
    expect(motionClipOf((await stored(id)).assets, stills[0])?.id).toBe(old.id);
    const second = await checkMotion(id, provider);
    const clips = second.project.assets.filter(isAiMotion);
    expect(clips.map((a) => a.id)).toEqual([second.created]);
    await expect(fs.access(assetPath(id, old))).rejects.toThrow();
    expect(readMotionState(second.project)).toEqual({ calls: 2 });
  });

  it("one clip at a time, a stale page buys nothing, and the song has a lifetime ceiling", async () => {
    const { id, stills } = await songWithStills(2);
    const provider = fakeProvider();
    await expect(startMotion(id, { still: stills[0], expectCalls: 3 }, provider)).rejects.toMatchObject({ status: 409 });
    expect(provider.start).not.toHaveBeenCalled();
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    await expect(startMotion(id, { still: stills[1], expectCalls: 1 }, provider)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("正在製作") });
    expect(provider.start).toHaveBeenCalledTimes(1);
    await checkMotion(id, provider);
    await updateProject(id, (p) => writeMotionState(p, { calls: MAX_AI_MOTION_CALLS }));
    await expect(startMotion(id, { still: stills[1], expectCalls: MAX_AI_MOTION_CALLS }, provider)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("達到上限") });
    expect(provider.start).toHaveBeenCalledTimes(1);
  });

  it("refuses what is not a generated still, a square canvas and a song without a design", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider();
    await expect(startMotion(id, { still: "nope", expectCalls: 0 }, provider)).rejects.toMatchObject({ status: 404 });
    await expect(startMotion(id, { expectCalls: 0 }, provider)).rejects.toMatchObject({ status: 400 });
    await expect(startMotion(id, { still: stills[0] }, provider)).rejects.toMatchObject({ status: 400 });
    await updateProject(id, (p) => {
      p.output = { ...p.output, preset: "custom", width: 1080, height: 1080 };
    });
    expect(motionShapeOf(await stored(id))).toBeNull();
    await expect(startMotion(id, { still: stills[0], expectCalls: 0 }, provider)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("方形") });
    await updateProject(id, (p) => {
      p.output = { ...p.output, preset: "custom", width: 1080, height: 1920 };
      p.plan = null;
    });
    expect(motionShapeOf(await stored(id))).toBe("portrait");
    await expect(startMotion(id, { still: stills[0], expectCalls: 0 }, provider)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("主視覺") });
    expect(provider.start).not.toHaveBeenCalled();
    expect(readMotionState(await stored(id))).toEqual({ calls: 0 });
  });
});

describe("motion job: what is counted", () => {
  it("gives the call back when the start was refused before anything was made; keeps it when the outcome is unknown", async () => {
    const { id, stills } = await songWithStills();
    const refused = fakeProvider({ start: vi.fn(async () => { throw new AiBackgroundError(429, "請求太多。這次不計入生成次數。", false, "stub-video"); }) });
    await expect(startMotion(id, { still: stills[0], expectCalls: 0 }, refused)).rejects.toMatchObject({ status: 429 });
    let state = readMotionState(await stored(id));
    expect(state.calls).toBe(0);
    expect(state.pending).toBeUndefined();
    expect(state.failed).toMatchObject({ still: stills[0], message: expect.stringContaining("請求太多") });
    expect(logs.some((l) => /ai-motion job .* outcome=refunded model=stub-video calls=0/.test(l))).toBe(true);

    const timedOut = fakeProvider({ start: vi.fn(async () => { throw new AiBackgroundError(504, "沒有回應。這次已計入生成次數。", true, "stub-video"); }) });
    await expect(startMotion(id, { still: stills[0], expectCalls: 0 }, timedOut)).rejects.toMatchObject({ status: 504 });
    state = readMotionState(await stored(id));
    expect(state).toMatchObject({ calls: 1, failed: { still: stills[0] } });
    expect(state.pending).toBeUndefined();

    const crashed = fakeProvider({ start: vi.fn(async () => { throw new Error("boom"); }) });
    await expect(startMotion(id, { still: stills[0], expectCalls: 1 }, crashed)).rejects.toMatchObject({ status: 502 });
    expect(readMotionState(await stored(id)).calls).toBe(2);
  });

  it("gives the call back when the interaction ended without a clip; keeps it when the clip could not be used", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider({
      check: vi.fn().mockResolvedValueOnce({ kind: "failed", status: 422, message: "內容安全審查擋下了這次生成。這次不計入生成次數。", billed: false }).mockResolvedValueOnce({ kind: "failed", status: 502, message: "影片無法使用。這次已計入生成次數。", billed: true }),
    });
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    const blocked = await checkMotion(id, provider);
    expect(readMotionState(blocked.project)).toMatchObject({ calls: 0, failed: { still: stills[0], message: expect.stringContaining("內容安全審查") } });
    expect(readMotionState(blocked.project).pending).toBeUndefined();
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    // a new press clears the last failure
    expect(readMotionState(await stored(id)).failed).toBeUndefined();
    const unusable = await checkMotion(id, provider);
    expect(readMotionState(unusable.project)).toMatchObject({ calls: 1, failed: { message: expect.stringContaining("已計入") } });
    expect(unusable.project.assets.filter(isAiMotion)).toEqual([]);
  });

  it("gives the call back when the still's file cannot be read (nothing was sent)", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider();
    const still = (await stored(id)).assets.find((a) => a.id === stills[0])!;
    await fs.rm(assetPath(id, still));
    await expect(startMotion(id, { still: stills[0], expectCalls: 0 }, provider)).rejects.toMatchObject({ status: 500, message: expect.stringContaining("不計入") });
    expect(provider.start).not.toHaveBeenCalled();
    expect(readMotionState(await stored(id))).toMatchObject({ calls: 0 });
  });

  it("a deleted still takes its clip, and a clip still being made for it is thrown away", async () => {
    const { id, stills } = await songWithStills(2);
    const provider = fakeProvider();
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    const made = await checkMotion(id, provider);
    const first = made.project.assets.find((a) => a.id === made.created)!;
    await startMotion(id, { still: stills[1], expectCalls: 1 }, provider);

    // deleting the still that has a clip removes both files; the other still's pending clip stays
    let res = await deleteAsset(new Request("http://localhost", { method: "DELETE" }), assetCtx(id, stills[0]));
    expect(res.status).toBe(200);
    let now = await stored(id);
    expect(now.assets.map((a) => a.id)).toEqual([stills[1]]);
    await expect(fs.access(assetPath(id, first))).rejects.toThrow();
    expect(readMotionState(now)).toMatchObject({ calls: 2, pending: { still: stills[1] } });

    // deleting the still whose clip is pending abandons it: the next check asks nobody and stores nothing
    res = await deleteAsset(new Request("http://localhost", { method: "DELETE" }), assetCtx(id, stills[1]));
    expect(res.status).toBe(200);
    now = await stored(id);
    expect(readMotionState(now)).toEqual({ calls: 2 });
    const calls = provider.check.mock.calls.length;
    const after = await checkMotion(id, provider);
    expect(provider.check.mock.calls.length).toBe(calls);
    expect(after.project.assets).toEqual([]);
  });

  it("a clip that arrives for a still deleted during the check is not kept, and the call stays counted", async () => {
    const { id, stills } = await songWithStills();
    const gate = Promise.withResolvers<{ kind: "done"; clip: GeneratedClip }>();
    const asked = Promise.withResolvers<void>();
    const provider = fakeProvider({ check: vi.fn(() => { asked.resolve(); return gate.promise; }) });
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    const checking = checkMotion(id, provider);
    await asked.promise;
    await deleteAsset(new Request("http://localhost", { method: "DELETE" }), assetCtx(id, stills[0]));
    gate.resolve({ kind: "done", clip: clip() });
    const result = await checking;
    expect(result.created).toBeUndefined();
    expect(result.project.assets).toEqual([]);
    expect(readMotionState(result.project).calls).toBe(1);
    expect((await fs.readdir(assetsDir(id))).filter((f) => /\.(mp4|webm)$/.test(f))).toEqual([]);
  });

  it("only one request fetches at a time, and a killed one's lease expires", async () => {
    const { id, stills } = await songWithStills();
    const gate = Promise.withResolvers<{ kind: "pending" }>();
    const asked = Promise.withResolvers<void>();
    const provider = fakeProvider({ check: vi.fn(() => { asked.resolve(); return gate.promise; }) });
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    const first = checkMotion(id, provider);
    await asked.promise;
    const second = await checkMotion(id, provider);
    expect(provider.check).toHaveBeenCalledTimes(1);
    expect(readMotionState(second.project).pending?.lease).toBeDefined();
    gate.resolve({ kind: "pending" });
    await first;
    // a request that died while fetching left its lease behind: it blocks until it expires
    const start = Date.now();
    await updateProject(id, (p) => {
      const state = readMotionState(p);
      writeMotionState(p, { ...state, pending: { ...state.pending!, lease: { id: "dead", until: start + CHECK_LEASE_MS } } });
    });
    await checkMotion(id, provider);
    expect(provider.check).toHaveBeenCalledTimes(1);
    vi.useFakeTimers({ toFake: ["Date"], now: start + CHECK_LEASE_MS + 1 });
    provider.check.mockResolvedValueOnce({ kind: "pending" });
    await checkMotion(id, provider);
    expect(provider.check).toHaveBeenCalledTimes(2);
  });

  it("gives up a start that died before the provider answered, and a clip that never arrives; both stay counted", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider({ check: vi.fn(async () => ({ kind: "pending" as const })) });
    const start = Date.now();
    // the start request was killed after counting the call: no interaction, a lease that runs out
    await updateProject(id, (p) => writeMotionState(p, { calls: 1, pending: { id: "p1", still: stills[0], startedAt: start, lease: { id: "l1", until: start + START_LEASE_MS } } }));
    expect((await checkMotion(id, provider)).project.assets.filter(isAiMotion)).toEqual([]);
    expect(readMotionState(await stored(id)).pending).toBeDefined();
    vi.useFakeTimers({ toFake: ["Date"], now: start + START_LEASE_MS + 1 });
    let state = readMotionState((await checkMotion(id, provider)).project);
    expect(state).toMatchObject({ calls: 1, failed: { still: stills[0], message: expect.stringContaining("開始時中斷") } });
    expect(state.pending).toBeUndefined();
    expect(provider.check).not.toHaveBeenCalled();
    // a new press is possible right away
    await startMotion(id, { still: stills[0], expectCalls: 1 }, provider);
    await checkMotion(id, provider);
    expect(readMotionState(await stored(id)).pending).toBeDefined();
    vi.setSystemTime(Date.now() + MOTION_GIVE_UP_MS + 1000);
    state = readMotionState((await checkMotion(id, provider)).project);
    expect(state).toMatchObject({ calls: 2, failed: { message: expect.stringContaining("停止等待") } });
    expect(state.pending).toBeUndefined();
  });
});

describe("motion routes", () => {
  it("GET says what a press buys and whether the song can make a clip", async () => {
    const { id } = await songWithStills();
    expect((await get(id)).body).toMatchObject({ enabled: false, disabledReason: "no-key", supported: false, calls: 0, maxCalls: MAX_AI_MOTION_CALLS });
    vi.stubEnv("OPENAI_API_KEY", "sk-test-0123456789");
    const openai = (await get(id)).body;
    expect(openai).toMatchObject({ enabled: true, provider: "openai", supported: false });
    expect(openai.blocked).toContain("Google Gemini");
    vi.stubEnv("GEMINI_API_KEY", KEY);
    vi.stubEnv("AI_MOTION_RESOLUTION", "360p");
    const ready = (await get(id)).body;
    expect(ready).toMatchObject({ enabled: true, provider: "gemini", supported: true, seconds: AI_MOTION_SECONDS, resolution: "360p", calls: 0 });
    expect(ready.blocked).toBeUndefined();
    expect(ready.assets).toHaveLength(1);
    await updateProject(id, (p) => {
      p.output = { ...p.output, preset: "custom", width: 1080, height: 1080 };
    });
    const square = (await get(id)).body;
    expect(square.supported).toBe(false);
    expect(square.blocked).toContain("方形");
    expect((await GET(new Request("http://localhost"), ctx("000000000000"))).status).toBe(404);
  });

  it("POST starts the clip, the page then checks until it is in the asset list", async () => {
    const { id, stills } = await songWithStills();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork(running("v1_route"), running("v1_route"), completed(MP4, "v1_route"));
    const started = await post(id, { still: stills[0], expectCalls: 0 });
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ calls: 1, pending: { still: stills[0], startedAt: expect.any(String) } });
    expect(started.body.blocked).toContain("正在製作");
    expect(started.body.created).toBeUndefined();
    expect(bodyOf(network).input[0]).toEqual({ type: "image", mime_type: "image/png", data: Buffer.from(STILL_PNG).toString("base64") });

    const waiting = await check(id);
    expect(waiting.body).toMatchObject({ calls: 1, pending: { still: stills[0] } });
    const done = await check(id);
    expect(done.status).toBe(200);
    expect(done.body.pending).toBeUndefined();
    expect(done.body.blocked).toBeUndefined();
    const asset = done.body.assets.find((a) => a.id === done.body.created)!;
    expect(asset).toMatchObject({ kind: "video", motionOf: stills[0], width: 640, height: 360, duration: 4 });
    // nothing pending: a further check asks nobody
    await check(id);
    expect(network).toHaveBeenCalledTimes(3);
    expect(String(network.mock.calls[1][0])).toBe("https://generativelanguage.googleapis.com/v1beta/interactions/v1_route");
  });

  it("a failed generation is told by the status until the next press, and is not counted", async () => {
    const { id, stills } = await songWithStills();
    vi.stubEnv("GEMINI_API_KEY", KEY);
    stubNetwork(running(), Response.json({ id: "v1_abc", status: "failed", errors: [{ code: "SAFETY", message: "blocked by safety policy" }] }));
    await post(id, { still: stills[0], expectCalls: 0 });
    const failed = await check(id);
    expect(failed.status).toBe(200);
    expect(failed.body).toMatchObject({ calls: 0, failed: { still: stills[0], message: expect.stringContaining("內容安全審查") } });
    expect(failed.body.pending).toBeUndefined();
    expect((await get(id)).body.failed?.still).toBe(stills[0]);
  });

  it("refuses a press the server would not pay for", async () => {
    const { id, stills } = await songWithStills();
    const body = { still: stills[0], expectCalls: 0 };
    expect((await post(id, body)).status).toBe(403); // no key
    vi.stubEnv("OPENAI_API_KEY", "sk-test-0123456789");
    const openai = await post(id, body);
    expect(openai.status).toBe(403);
    expect(openai.body.error).toContain("Google Gemini");
    vi.stubEnv("GEMINI_API_KEY", KEY);
    const network = stubNetwork();
    expect((await post(id, body, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await check(id, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post(id, body, { "content-type": "text/plain" })).status).toBe(415);
    expect((await post(id, { still: stills[0], expectCalls: 5 })).status).toBe(409);
    vi.stubEnv("VERCEL", "1");
    const open = await post(id, body);
    expect(open.status).toBe(403);
    expect(open.body.error).toContain("LIVELYRICS_PASSWORD");
    expect(network).not.toHaveBeenCalled();
    expect(readMotionState(await stored(id))).toEqual({ calls: 0 });
  });

  it("without a key a check only answers the state", async () => {
    const { id, stills } = await songWithStills();
    await updateProject(id, (p) => writeMotionState(p, { calls: 1, pending: { id: "p1", still: stills[0], startedAt: Date.now(), interaction: "v1_abc", model: "m" } }));
    const network = stubNetwork();
    const answer = await check(id);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ enabled: false, calls: 1, pending: { still: stills[0] } });
    expect(network).not.toHaveBeenCalled();
  });
});

describe("motion clips in the asset routes", () => {
  const patch = async (id: string, assetId: string, body: unknown) => {
    const res = await patchAsset(new Request(`http://localhost/api/projects/${id}/assets/${assetId}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), assetCtx(id, assetId));
    return { status: res.status, body: (await res.json()) as { asset: Asset; assets: Asset[]; error?: string } };
  };

  it("round 37: only the server says a clip is a seamless loop; a PATCH can neither set nor clear it", async () => {
    const { id, stills } = await songWithStills(2);
    const looping = fakeProvider({ start: vi.fn(async () => ({ kind: "pending" as const, interaction: "v1_loop", model: "stub-video", loop: true })) });
    await startMotion(id, { still: stills[0], expectCalls: 0 }, looping);
    const loopId = (await checkMotion(id, looping)).created!;
    const kept = await patch(id, loopId, { name: "循環", motionLoop: false, stageOff: true });
    expect(kept.body.asset).toMatchObject({ name: "循環", motionLoop: true, stageOff: true });
    const open = fakeProvider();
    await startMotion(id, { still: stills[1], expectCalls: 1 }, open);
    const openId = (await checkMotion(id, open)).created!;
    expect((await patch(id, openId, { motionLoop: true })).body.asset.motionLoop).toBeUndefined();
    // a still is never one
    expect((await patch(id, stills[0], { motionLoop: true })).body.asset.motionLoop).toBeUndefined();
  });

  it("a clip can be switched off and renamed, and stays the video of its still", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider();
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    const made = await checkMotion(id, provider);
    const clipId = made.created!;
    const off = await patch(id, clipId, { stageOff: true });
    expect(off.status).toBe(200);
    expect(off.body.asset).toMatchObject({ stageOff: true, kind: "video", motionOf: stills[0], origin: "ai-background" });
    expect(stageMotionOf(off.body.assets, stills[0])).toBeNull();
    const renamed = await patch(id, clipId, { name: "慢慢飄", tags: ["副歌", AI_MOTION_TAG, "ai 生成"], stageOff: false });
    expect(renamed.body.asset).toMatchObject({ name: "慢慢飄", kind: "video", motionOf: stills[0], tags: [AI_BACKGROUND_TAG, AI_MOTION_TAG, "副歌"] });
    expect(renamed.body.asset.stageOff).toBeUndefined();
    expect(stageMotionOf(renamed.body.assets, stills[0])?.id).toBe(clipId);
    expect((await patch(id, clipId, { kind: "image" })).status).toBe(400);
    // the still keeps its own label
    expect((await patch(id, stills[0], { tags: [AI_MOTION_TAG] })).body.asset.tags).toEqual([AI_BACKGROUND_TAG]);
  });

  it("deleting a clip leaves its still; the place and the call are not given back", async () => {
    const { id, stills } = await songWithStills();
    const provider = fakeProvider();
    await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
    const made = await checkMotion(id, provider);
    const clipAsset = made.project.assets.find((a) => a.id === made.created)!;
    const res = await deleteAsset(new Request("http://localhost", { method: "DELETE" }), assetCtx(id, clipAsset.id));
    expect(res.status).toBe(200);
    const now = await stored(id);
    expect(now.assets.map((a) => a.id)).toEqual([stills[0]]);
    await expect(fs.access(assetPath(id, clipAsset))).rejects.toThrow();
    expect(readMotionState(now)).toEqual({ calls: 1 });
  });
});

describe("motion job: cloud storage", () => {
  it("stores the clip in Vercel Blob and removes the clip it replaces", async () => {
    const db = await createTestDatabase();
    const blob = createFakeBlob();
    setStoresForTesting({ mode: "cloud", docs: createSqlDocumentStore(db.client, { retryDelayMs: 0 }), files: createBlobFileStore(blob) });
    try {
      const { id, stills } = await songWithStills(1, blob.put("audio/song.wav", "mock audio", "audio/wav"));
      const provider = fakeProvider();
      await startMotion(id, { still: stills[0], expectCalls: 0 }, provider);
      const first = await checkMotion(id, provider);
      const old = first.project.assets.find((a) => a.id === first.created)!;
      expect(old.blob?.pathname).toMatch(new RegExp(`^projects/${id}/.+\\.mp4$`));
      await startMotion(id, { still: stills[0], expectCalls: 1 }, provider);
      const second = await checkMotion(id, provider);
      const clips = second.project.assets.filter(isAiMotion);
      expect(clips).toHaveLength(1);
      expect(clips[0].id).toBe(second.created);
      expect(clips[0].blob?.url).not.toBe(old.blob?.url);
      expect(readMotionState(second.project)).toEqual({ calls: 2 });
    } finally {
      await db.close();
    }
  }, 30_000);
});
